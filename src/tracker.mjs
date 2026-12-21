/**
 * Трекер сигналов: живые карточки, результаты (макс. PNL) и итоги дня (UTC).
 *
 * Экономия сообщений: в канале живут максимум два «рабочих» сообщения —
 * ИТОГ прошлого сигнала и текущий сигнал (обновляется каждый цикл).
 * Старые итоги удаляются; последние два сообщения дня (UTC) остаются как архив,
 * а после полуночи UTC постятся итоги дня — и сканирование идёт дальше без пауз.
 */
import { num, round } from "./lib/http.mjs";
import * as State from "./state.mjs";
import { pnlPct } from "./analysis/metrics.mjs";
import { formatLiveCard, formatResultCard, formatDaySummary } from "./analysis/format.mjs";

const defaultLog = (...a) => console.log(...a);

/** Обновить текущую/максимальную цену сигнала и PNL (чистая функция над записью). */
export function updatePeak(sig, { mc = 0, price = 0, now = Date.now() } = {}) {
  if (num(mc) > 0) {
    sig.lastMc = num(mc);
    sig.lastAt = now;
    if (!(num(sig.peakMc) >= num(mc))) {
      sig.peakMc = num(mc);
      sig.peakAt = now;
    }
  }
  if (num(price) > 0) {
    sig.lastPrice = num(price);
    if (!(num(sig.peakPrice) >= num(price))) sig.peakPrice = num(price);
  }
  sig.maxPnlPct = pnlPct(sig.entryMc, sig.peakMc) ?? num(sig.maxPnlPct) ?? 0;
  sig.lastPnlPct = pnlPct(sig.entryMc, sig.lastMc) ?? sig.maxPnlPct ?? 0;
  return sig;
}

/** Статистика дня UTC по сигналам (чистая функция — покрыта тестом). */
export function dayStats(signals, date, winPnlPct = 25) {
  const list = (signals || []).filter((s) => s.day === date && num(s.maxPnlPct) != null);
  let wins = 0;
  let losses = 0;
  let pnlSum = 0;
  let best = null;
  let worst = null;
  let narrativeCount = 0;
  for (const s of list) {
    const p = num(s.maxPnlPct);
    pnlSum += p;
    if (p >= winPnlPct) wins++;
    else losses++;
    if (!best || p > num(best.maxPnlPct)) best = s;
    if (!worst || p < num(worst.maxPnlPct)) worst = s;
    if (s.kind === "narrative") narrativeCount++;
  }
  const total = wins + losses;
  return {
    date,
    total,
    wins,
    losses,
    winPnlPct,
    winrate: total ? Math.round((wins / total) * 100) : 0,
    pnlSum: round(pnlSum, 1),
    avgPnl: total ? round(pnlSum / total, 1) : 0,
    best: best && { symbol: best.symbol, maxPnlPct: num(best.maxPnlPct), mint: best.mint },
    worst: worst && { symbol: worst.symbol, maxPnlPct: num(worst.maxPnlPct), mint: worst.mint },
    narrativeCount,
  };
}

/** Закрыть сигнал: зафиксировать максимум, отредактировать сообщение в ИТОГ, выучить смарт-кошельки. */
export async function closeSignal({ state, sig, now, cfg, d, log = defaultLog, out = {} }) {
  if (!sig || sig.status !== "active") return sig;
  const winPnlPct = num(cfg?.results?.winPnlPct ?? 25);
  sig.status = "closed";
  sig.closedAt = now;
  sig.maxPnlPct = pnlPct(sig.entryMc, sig.peakMc) ?? num(sig.maxPnlPct) ?? 0;
  sig.win = num(sig.maxPnlPct) >= winPnlPct;
  sig.winPnlPct = winPnlPct;
  if (sig.msgId && typeof d?.edit === "function") {
    try {
      await d.edit(sig.msgId, formatResultCard(sig, { now }));
      out.closed = (out.closed || 0) + 1;
    } catch (e) {
      log(`[track] не удалось обновить итог $${sig.symbol}: ${e.message}`);
    }
  }
  // Самообучение «смарт-кошельков»: токен дал ≥ +100% → ранние покупатели запоминаются
  if (num(sig.maxPnlPct) >= 100 && Array.isArray(sig.meta?.earlyWallets) && sig.meta.earlyWallets.length) {
    state.smart = state.smart || {};
    for (const w of sig.meta.earlyWallets) {
      const rec = state.smart[w] || { hits: 0, at: now };
      rec.hits += 1;
      rec.at = now;
      state.smart[w] = rec;
    }
  }
  return sig;
}

/** Удалить старые сообщения-итоги: в канале остаётся только последний (+ архив дня). */
export async function pruneOldResults({ state, d, log = defaultLog, out = {} }) {
  const results = (state.signals || []).filter((s) => (s.kind || "signal") === "signal" && s.status === "closed" && s.msgId);
  results.sort((a, b) => num(b.closedAt) - num(a.closedAt));
  for (let i = 1; i < results.length; i++) {
    const s = results[i];
    if (s.keep || s.msgDeleted) continue;
    if (typeof d?.del !== "function") break;
    try {
      await d.del(s.msgId);
      s.msgDeleted = true;
      out.deleted = (out.deleted || 0) + 1;
    } catch (e) {
      log(`[track] не удалось удалить итог $${s.symbol} #${s.msgId}: ${e.message}`);
      s.msgDeleted = true; // не пытаемся бесконечно
    }
  }
}

/** Обновить живую карточку: свежий MC/цена, пик, отредактировать сообщение. */
export async function refreshActive({ state, sig, now, cfg, d, log = defaultLog, out = {} }) {
  if (typeof d?.pairFor === "function") {
    try {
      const pair = await d.pairFor(sig.mint);
      if (pair) updatePeak(sig, { mc: pair.mcUsd, price: pair.priceUsd, now });
    } catch (e) {
      log(`[track] цена $${sig.symbol}: ${e.message}`);
    }
  }
  const liveMinutes = num(cfg?.results?.liveMinutes) || 180;
  if (now - num(sig.at) >= liveMinutes * 60_000) {
    await closeSignal({ state, sig, now, cfg, d, log, out });
    return;
  }
  if (sig.msgId && typeof d?.edit === "function") {
    try {
      await d.edit(sig.msgId, formatLiveCard(sig, { now }));
      out.edited = (out.edited || 0) + 1;
    } catch (e) {
      log(`[track] не удалось обновить карточку $${sig.symbol}: ${e.message}`);
    }
  }
}

/** Закрыть активные сигналы этого типа (перед новым сигналом они станут «ИТОГом»). */
export async function prepareSlot({ state, kind = "signal", now, cfg, d, log = defaultLog, out = {} }) {
  const prevs = (state.signals || []).filter((s) => s.status === "active" && (s.kind || "signal") === kind);
  for (const s of prevs) await closeSignal({ state, sig: s, now, cfg, d, log, out });
  if (kind === "signal") await pruneOldResults({ state, d, log, out });
  return out;
}

/** Зарегистрировать новый сигнал (после успешной отправки сообщения). */
export function registerSignal({ state, now, rec }) {
  const kind = rec.kind || "signal";
  const sig = {
    ...rec,
    kind,
    status: "active",
    day: State.todayKey(now),
    at: now,
    peakMc: rec.entryMc,
    peakPrice: rec.entryPrice,
    peakAt: now,
    lastMc: rec.entryMc,
    lastPrice: rec.entryPrice,
    lastAt: now,
    maxPnlPct: 0,
    lastPnlPct: 0,
    keep: kind === "narrative", // срочные посты не удаляем
  };
  state.signals = Array.isArray(state.signals) ? state.signals : [];
  state.signals.unshift(sig);
  if (state.signals.length > 300) state.signals.length = 300;
  return sig;
}

/** Один шаг трекера за цикл: живые карточки → смена дня UTC (итоги) → чистка старых итогов. */
export async function trackCycle({ state, cfg, now = Date.now(), d, log = defaultLog }) {
  const out = { edited: 0, closed: 0, deleted: 0, summary: null };
  const results = cfg?.results || {};
  const today = State.todayKey(now);
  const lastDay = state.daySummary?.date || "";
  state.signals = Array.isArray(state.signals) ? state.signals : [];

  // 1) обновить живые карточки
  for (const sig of state.signals.filter((s) => s.status === "active")) {
    await refreshActive({ state, sig, now, cfg, d, log, out });
  }

  // 2) смена дня UTC: закрыть активные, подвести итоги — и работать дальше
  if (lastDay !== today) {
    for (const sig of state.signals.filter((s) => s.status === "active")) {
      await closeSignal({ state, sig, now, cfg, d, log, out });
    }
    if (lastDay) {
      // последние два сообщения дня остаются в канале как архив
      const dayClosed = state.signals.filter((s) => s.day === lastDay && s.msgId).sort((a, b) => num(a.at) - num(b.at));
      for (const s of dayClosed.slice(-2)) s.keep = true;
      const stats = dayStats(state.signals, lastDay, num(results.winPnlPct) ?? 25);
      if (stats.total > 0 && typeof d?.send === "function") {
        try {
          await d.send(formatDaySummary(stats, { now }));
          out.summary = stats;
        } catch (e) {
          log(`[track] не удалось отправить итоги дня: ${e.message}`);
        }
      }
    }
    state.daySummary = { date: today, at: now };
  }

  // 3) старые итоги — вон (остаются последний и архив дня)
  await pruneOldResults({ state, d, log, out });
  return out;
}