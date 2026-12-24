/**
 * Трекер сигналов v3.
 *
 * Жизненный цикл сообщений в канале:
 *   1) публикация сигнала/нарратива → «живая карточка» (правится каждый цикл);
 *   2) выход (время 30–50 мин, откат от пика, обвал за цикл, новый сигнал) →
 *      сообщение сигнала УДАЛЯЕТСЯ, публикуется ИТОГ с PNL на выходе;
 *   3) при следующем ИТОГЕ старый ИТОГ удаляется (в канале один ИТОГ + активные карточки);
 *   4) в 00:00 UTC: активные закрываются тихо → ИТОГИ ДНЯ → все сигналы/итоги дня удаляются.
 * ИТОГИ ДНЯ в state.signals не хранятся и не удаляются никогда.
 */
import { num, round } from "./lib/http.mjs";
import * as State from "./state.mjs";
import { pnlPct } from "./analysis/metrics.mjs";
import { riskScore } from "./analysis/risk.mjs";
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

/**
 * Пора ли выходить из сделки (чистая функция — покрыта тестом).
 * cfg.results: holdMinMinutes=30, holdBaseMinutes=50, holdExtendedMinutes=180,
 * extendMinPnlPct=30, trailingStopFromPeakPct=35, crashOneCyclePct=30.
 * @returns {{exit:boolean, reason?:string, note?:string}}
 */
export function shouldExit(sig, now, cfg = {}) {
  const r = cfg.results || {};
  const holdMin = num(r.holdMinMinutes ?? 30);
  const base = num(r.holdBaseMinutes ?? 50);
  const ext = num(r.holdExtendedMinutes ?? 180);
  const extendMin = num(r.extendMinPnlPct ?? 30);
  const trailPct = num(r.trailingStopFromPeakPct ?? 35);
  const crashPct = num(r.crashOneCyclePct ?? 30);
  const elapsedMin = (now - num(sig.at)) / 60_000;
  if (elapsedMin < holdMin) return { exit: false };

  const peak = num(sig.peakMc) || num(sig.entryMc);
  const last = num(sig.lastMc) || peak;
  const prev = num(sig.prevMc) || last;
  const drawdown = peak > 0 ? ((peak - last) / peak) * 100 : 0;
  const oneCycle = prev > 0 ? ((prev - last) / prev) * 100 : 0;

  if (oneCycle >= crashPct) return { exit: true, reason: "crash", note: `резкий обвал за цикл −${round(oneCycle, 0)}%` };
  if (drawdown >= trailPct) return { exit: true, reason: "trail", note: `откат от пика −${round(drawdown, 0)}%` };

  const extended = num(sig.maxPnlPct) >= extendMin;
  if (extended) {
    sig.extended = true;
    if (elapsedMin >= ext) {
      return { exit: true, reason: "time", note: `по времени ${Math.round(elapsedMin)}м (монета росла — держали дольше)` };
    }
    return { exit: false };
  }
  if (elapsedMin >= base) return { exit: true, reason: "time", note: `по времени ${Math.round(elapsedMin)}м` };
  return { exit: false };
}

/** Удалить старые сообщения-ИТОГи: если задан keepMsgId — оставить только его. */
export async function pruneOldResults({ state, d, log = defaultLog, out = {}, keepMsgId = null }) {
  const withRes = (state.signals || []).filter((s) => s.resultMsgId && !s.resultDeleted);
  for (const s of withRes) {
    if (keepMsgId != null && s.resultMsgId === keepMsgId) continue;
    if (typeof d?.del !== "function") break;
    try {
      await d.del(s.resultMsgId);
      s.resultDeleted = true;
      out.deleted = (out.deleted || 0) + 1;
    } catch (e) {
      log(`[track] не удалось удалить ИТОГ $${s.symbol} #${s.resultMsgId}: ${e.message}`);
      s.resultDeleted = true;
    }
  }
}

/**
 * Закрыть сигнал: зафиксировать выход (PNL на выходе), удалить карточку сигнала,
 * удалить предыдущий ИТОГ и опубликовать новый ИТОГ (если не silent).
 */
export async function closeSignal({ state, sig, now, cfg, d, log = defaultLog, out = {}, silent = false, reason = null, note = null }) {
  if (!sig || sig.status !== "active") return sig;
  sig.status = "closed";
  sig.closedAt = now;
  sig.exitReason = reason || sig.exitReason || "time";
  if (note) sig.exitNote = note;
  sig.exitMc = num(sig.lastMc) || num(sig.peakMc) || num(sig.entryMc);
  sig.exitPnlPct = pnlPct(sig.entryMc, sig.exitMc) ?? num(sig.lastPnlPct) ?? 0;
  sig.maxPnlPct = pnlPct(sig.entryMc, sig.peakMc) ?? num(sig.maxPnlPct) ?? 0;
  sig.win = num(sig.exitPnlPct) > 0;

  if (!silent) {
    // 1) удалить карточку сигнала/нарратива
    if (sig.msgId && !sig.msgDeleted && typeof d?.del === "function") {
      try {
        await d.del(sig.msgId);
        sig.msgDeleted = true;
        out.deleted = (out.deleted || 0) + 1;
      } catch (e) {
        log(`[track] не удалось удалить сигнал $${sig.symbol} #${sig.msgId}: ${e.message}`);
        sig.msgDeleted = true;
      }
    }
    // 2) старый ИТОГ — вон (в канале остаётся только один, самый свежий)
    await pruneOldResults({ state, d, log, out });
    // 3) отправить новый ИТОГ
    if (typeof d?.send === "function") {
      try {
        const msg = await d.send(formatResultCard(sig, { now }));
        sig.resultMsgId = msg?.message_id ?? null;
        out.closed = (out.closed || 0) + 1;
      } catch (e) {
        log(`[track] не удалось отправить ИТОГ $${sig.symbol}: ${e.message}`);
      }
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

/** Обновить живую карточку: свежий MC/цена/ликвидность, решение о выходе, риск «на сейчас». */
export async function refreshActive({ state, sig, now, cfg, d, log = defaultLog, out = {} }) {
  sig.prevMc = num(sig.lastMc) || num(sig.entryMc);
  if (typeof d?.pairFor === "function") {
    try {
      const pair = await d.pairFor(sig.mint);
      if (pair) {
        updatePeak(sig, { mc: pair.mcUsd, price: pair.priceUsd, now });
        if (num(pair.liqUsd) > 0) sig.curLiqUsd = num(pair.liqUsd);
        if (pair.priceChange1h != null && Number.isFinite(Number(pair.priceChange1h))) sig.curPriceChange1h = Number(pair.priceChange1h);
      }
    } catch (e) {
      log(`[track] цена $${sig.symbol}: ${e.message}`);
    }
  }

  const decided = shouldExit(sig, now, cfg);
  if (decided.exit) {
    await closeSignal({ state, sig, now, cfg, d, log, out, reason: decided.reason, note: decided.note });
    return;
  }

  if (sig.msgId && typeof d?.edit === "function") {
    let risk = null;
    try {
      if (sig.factsSnapshot) {
        const snap = { ...sig.factsSnapshot };
        snap.mcUsd = num(sig.lastMc) || snap.mcUsd;
        if (sig.curLiqUsd != null) snap.liqUsd = sig.curLiqUsd;
        if (num(snap.mcUsd) > 0 && num(snap.liqUsd) > 0) snap.liqMcPct = (num(snap.liqUsd) / num(snap.mcUsd)) * 100;
        if (snap.ageMin != null) snap.ageMin = num(snap.ageMin) + (now - num(sig.at)) / 60_000;
        if (sig.curPriceChange1h != null) snap.priceChange1h = sig.curPriceChange1h;
        risk = riskScore(snap);
      }
    } catch {
      /* риск не критичен для карточки */
    }
    try {
      await d.edit(sig.msgId, formatLiveCard(sig, { risk, now }));
      out.edited = (out.edited || 0) + 1;
    } catch (e) {
      log(`[track] не удалось обновить карточку $${sig.symbol}: ${e.message}`);
    }
  }
}

/** Закрыть активные сигналы этого типа (перед публикацией нового → прошлый становится ИТОГОМ). */
export async function prepareSlot({ state, kind = "signal", now, cfg, d, log = defaultLog, out = {} }) {
  const prevs = (state.signals || []).filter((s) => s.status === "active" && (s.kind || "signal") === kind);
  for (const s of prevs) {
    await closeSignal({ state, sig: s, now, cfg, d, log, out, reason: "new_signal", note: "новый сигнал" });
  }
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
    prevMc: rec.entryMc,
    peakMc: rec.entryMc,
    peakPrice: rec.entryPrice,
    peakAt: now,
    lastMc: rec.entryMc,
    lastPrice: rec.entryPrice,
    lastAt: now,
    maxPnlPct: 0,
    lastPnlPct: 0,
    extended: false,
    resultMsgId: null,
  };
  state.signals = Array.isArray(state.signals) ? state.signals : [];
  state.signals.unshift(sig);
  if (state.signals.length > 300) state.signals.length = 300;
  return sig;
}

/** Статистика дня UTC по PNL на выходе + симуляция «старт 1 SOL, заходим во все сигналы по 100%». */
export function dayStats(signals, date, cfg = {}) {
  const startSol = num(cfg?.results?.dayStartSol ?? 1) || 1;
  const list = (signals || []).filter((s) => s.day === date);
  const ordered = list.slice().sort((a, b) => num(a.at) - num(b.at));
  let wins = 0;
  let losses = 0;
  let pnlSum = 0;
  let best = null;
  let worst = null;
  let narrativeCount = 0;
  let bal = startSol;
  for (const s of ordered) {
    const p = num(s.exitPnlPct ?? s.lastPnlPct ?? s.maxPnlPct);
    pnlSum += p;
    if (p > 0) wins++;
    else losses++;
    if (!best || p > best.exitPnlPct) best = { symbol: s.symbol, exitPnlPct: p, mint: s.mint };
    if (!worst || p < worst.exitPnlPct) worst = { symbol: s.symbol, exitPnlPct: p, mint: s.mint };
    if (s.kind === "narrative") narrativeCount++;
    bal = bal * Math.max(0, 1 + p / 100);
  }
  const total = wins + losses;
  return {
    date,
    total,
    wins,
    losses,
    winrate: total ? Math.round((wins / total) * 100) : 0,
    pnlSum: round(pnlSum, 1),
    avgPnl: total ? round(pnlSum / total, 1) : 0,
    best,
    worst,
    narrativeCount,
    startSol,
    balanceSol: round(bal, 3),
    balancePct: round((bal / startSol - 1) * 100, 1),
  };
}

/** Один шаг трекера за цикл: смена дня UTC (итоги + очистка) → живые карточки/выходы. */
export async function trackCycle({ state, cfg, now = Date.now(), d, log = defaultLog }) {
  const out = { edited: 0, closed: 0, deleted: 0, summary: null };
  const today = State.todayKey(now);
  const lastDay = state.daySummary?.date || "";
  state.signals = Array.isArray(state.signals) ? state.signals : [];

  // 1) смена дня UTC: тихо закрыть активные → ИТОГИ ДНЯ → удалить все сигналы/итоги этого дня
  if (lastDay && lastDay !== today) {
    for (const sig of state.signals.filter((s) => s.status === "active")) {
      await closeSignal({ state, sig, now, cfg, d, log, out, silent: true, reason: "day_end", note: "конец дня UTC" });
    }
    const stats = dayStats(state.signals, lastDay, cfg);
    if (stats.total > 0 && typeof d?.send === "function") {
      try {
        await d.send(formatDaySummary(stats, { now }));
        out.summary = stats;
      } catch (e) {
        log(`[track] не удалось отправить итоги дня: ${e.message}`);
      }
    }
    for (const sig of state.signals.filter((s) => s.day === lastDay)) {
      for (const [key, flag] of [["msgId", "msgDeleted"], ["resultMsgId", "resultDeleted"]]) {
        const id = sig[key];
        if (!id || sig[flag] || typeof d?.del !== "function") continue;
        try {
          await d.del(id);
          sig[flag] = true;
          out.deleted = (out.deleted || 0) + 1;
        } catch (e) {
          log(`[track] не удалось удалить сообщение $${sig.symbol} #${id}: ${e.message}`);
          sig[flag] = true;
        }
      }
    }
    state.daySummary = { date: today, at: now };
  } else if (!lastDay) {
    state.daySummary = { date: today, at: now };
  }

  // 2) живые карточки: обновление и правила выхода
  for (const sig of state.signals.filter((s) => s.status === "active")) {
    await refreshActive({ state, sig, now, cfg, d, log, out });
  }
  return out;
}