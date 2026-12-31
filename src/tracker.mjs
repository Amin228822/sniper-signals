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

/** Точка ряда MC: [время, капитализация]. */
function pushPoint(sig, now, mc) {
  if (!(num(mc) > 0)) return;
  if (!Array.isArray(sig.series)) sig.series = [];
  const t = Number(now) || Date.now();
  const last = sig.series[sig.series.length - 1];
  if (last && t - Number(last[0]) < 30_000) {
    last[1] = Math.round(num(mc));
    return;
  }
  sig.series.push([t, Math.round(num(mc))]);
  if (sig.series.length > 240) sig.series = sig.series.filter((_, i) => i % 2 === 0);
}

/** Проредить ряд до n точек (для закрытых сделок, чтобы state не пух). */
export function downsampleSeries(series, n = 90) {
  if (!Array.isArray(series) || series.length <= n) return Array.isArray(series) ? series : [];
  const step = series.length / n;
  const out = [];
  for (let i = 0; i < n; i++) out.push(series[Math.min(series.length - 1, Math.round(i * step))]);
  return out;
}

/** Обновить текущую/максимальную цену сигнала и PNL (чистая функция над записью). */
export function updatePeak(sig, { mc = 0, price = 0, now = Date.now() } = {}) {
  if (num(mc) > 0) {
    sig.lastMc = num(mc);
    sig.lastAt = now;
    if (!(num(sig.peakMc) >= num(mc))) {
      sig.peakMc = num(mc);
      sig.peakAt = now;
    }
    pushPoint(sig, now, mc);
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
export function shouldExit(sig, now, cfg = {}, ai = null) {
  const r = cfg.results || {};
  const holdMin = num(r.holdMinMinutes ?? 30);
  const base = num(r.holdBaseMinutes ?? 50);
  const ext = num(r.holdExtendedMinutes ?? 180);
  const extendMin = num(r.extendMinPnlPct ?? 30);
  const trailPct = num(r.trailingStopFromPeakPct ?? 35);
  const crashPct = num(r.crashOneCyclePct ?? 30);
  const stopPct = num(r.stopLossPct ?? 30);
  const keepPct = num(r.keepActivePnlPct ?? 100);
  const aiRiskExit = num(r.aiExitRiskScore ?? 60);
  const elapsedMin = (now - num(sig.at)) / 60_000;

  const peak = num(sig.peakMc) || num(sig.entryMc);
  const last = num(sig.lastMc) || peak;
  const prev = num(sig.prevMc) || last;
  const pnlNow = num(sig.lastPnlPct);
  const drawdown = peak > 0 ? ((peak - last) / peak) * 100 : 0;
  const oneCycle = prev > 0 ? ((prev - last) / prev) * 100 : 0;

  // «Растёт дальше»: пик ≥ keepActivePnlPct (по умолчанию +100%) → времени не боимся,
  // закрываем только на обвале (трейлинг от пика / обвал за цикл) или по стоп-лоссу.
  const kept = num(sig.maxPnlPct) >= keepPct;
  if (kept) sig.kept = true;

  if (elapsedMin < holdMin) return { exit: false };

  // 1) Стоп-лосс: в минус закрываем только на −stopPct % (по умолчанию −30%) и глубже.
  if (pnlNow <= -stopPct) {
    return { exit: true, reason: "stop", note: `стоп-лосс ${round(pnlNow, 1)}% (порог −${stopPct}%)` };
  }
  // 2) Резкий обвал за один цикл.
  if (oneCycle >= crashPct) return { exit: true, reason: "crash", note: `резкий обвал за цикл −${round(oneCycle, 0)}%` };
  // 3) Откат от пика (трейлинг-стоп).
  if (drawdown >= trailPct) return { exit: true, reason: "trail", note: `откат от пика −${round(drawdown, 0)}%` };
  // 4) Решение ИИ: риск «на сейчас» вырос выше порога → выходим, пока не поздно.
  if (ai && num(ai.riskScore) >= aiRiskExit && elapsedMin >= holdMin) {
    return {
      exit: true,
      reason: "ai",
      note: `ИИ: ${ai.reason || `риск вырос до ${Math.round(num(ai.riskScore))}/100`}`,
    };
  }
  // 5) Дальше — только по времени. Если монета выросла достаточно — держим до ext,
  //    если в минусе (но выше −30%) — тоже даём шанс восстановиться до ext.
  if (kept) return { exit: false };
  const extended = num(sig.maxPnlPct) >= extendMin;
  if (extended) {
    sig.extended = true;
    if (elapsedMin >= ext) {
      return { exit: true, reason: "time", note: `по времени ${Math.round(elapsedMin)}м (монета росла — держали дольше)` };
    }
    return { exit: false };
  }
  if (pnlNow < 0) {
    sig.extended = true;
    if (elapsedMin >= ext) return { exit: true, reason: "time", note: `по времени ${Math.round(elapsedMin)}м` };
    return { exit: false };
  }
  if (elapsedMin >= base) return { exit: true, reason: "time", note: `по времени ${Math.round(elapsedMin)}м` };
  return { exit: false };
}

/** Что ИИ «думает» о сделке прямо сейчас (для строки 🧠 в живой карточке). */
export function aiHoldNote(sig, now, cfg = {}, risk = null) {
  const r = cfg.results || {};
  const stopPct = num(r.stopLossPct ?? 30);
  const trailPct = num(r.trailingStopFromPeakPct ?? 35);
  const keepPct = num(r.keepActivePnlPct ?? 100);
  const elapsedMin = (now - num(sig.at)) / 60_000;
  const held = `в сделке ${Math.round(elapsedMin)}м`;
  if (num(sig.maxPnlPct) >= keepPct) {
    return `ИИ: держим без лимита времени (пик +${Math.round(num(sig.maxPnlPct))}%) — продаём на обвале −${trailPct}% от пика`;
  }
  if (num(sig.lastPnlPct) < 0) {
    return `ИИ: держим — стоп-лосс на −${stopPct}% (сейчас ${round(num(sig.lastPnlPct), 1)}%), ${held}`;
  }
  if (risk && num(risk.score) >= num(r.aiExitRiskScore ?? 60)) {
    return `ИИ: риск ${Math.round(num(risk.score))}/100 — выходим на следующем тике`;
  }
  return `ИИ: держим — ${held}`;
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
      s.resultVerified = true; // удалено наверняка — повторно не проверяем
      out.deleted = (out.deleted || 0) + 1;
    } catch (e) {
      // не помечаем удалённым: попробуем ещё раз на следующем тике (самолечение ниже)
      log(`[track] не удалось удалить ИТОГ $${s.symbol} #${s.resultMsgId}: ${e.message}`);
    }
  }
}

/**
 * Самолечение канала: в чате должен остаться ТОЛЬКО последний ИТОГ.
 * Вызывается на каждом тике трекера — если раньше удаление не прошло (сеть/лимит),
 * лишние ИТОГи будут добиты.
 */
export async function healResults({ state, d, log = defaultLog, out = {} } = {}) {
  const sigs = state.signals || [];
  const withRes = sigs.filter((s) => s.resultMsgId);
  if (!withRes.length) return out;
  const newest = withRes.slice().sort((a, b) => num(b.closedAt || b.at) - num(a.closedAt || a.at))[0];

  // 1) все «неудалённые» ИТОГи, кроме последнего
  await pruneOldResults({ state, d, log, out, keepMsgId: newest.resultMsgId });

  // 2) один раз проверяем записи, которые раньше были помечены удалёнными: если сообщение
  //    всё-таки висит в канале (старый баг с пометкой при ошибке) — добиваем.
  //    «message to delete not found» = сообщения нет, тоже считаем проверенным.
  if (typeof d?.del === "function") {
    const unverified = withRes
      .filter((s) => s.resultDeleted && !s.resultVerified && s.resultMsgId !== newest.resultMsgId)
      .slice(0, 8);
    for (const s of unverified) {
      s.resultVerified = true;
      try {
        await d.del(s.resultMsgId);
        out.deleted = (out.deleted || 0) + 1;
        log(`[track] добил зависший ИТОГ $${s.symbol} #${s.resultMsgId}`);
      } catch {
        /* сообщения уже нет — ок */
      }
    }
    const cards = sigs
      .filter((s) => s.status !== "active" && s.msgId && s.msgDeleted && !s.cardVerified && s.msgId !== newest.resultMsgId)
      .slice(0, 8);
    for (const s of cards) {
      s.cardVerified = true;
      try {
        await d.del(s.msgId);
        out.deleted = (out.deleted || 0) + 1;
        log(`[track] добил зависшую карточку $${s.symbol} #${s.msgId}`);
      } catch {
        /* сообщения уже нет — ок */
      }
    }
  }
  return out;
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
  // Закрытая сделка не нуждается в снапшоте фактов (это самый тяжёлый кусок записи) —
  // выкидываем, чтобы state.json не пух; ряд MC прореживаем, но оставляем (график в Mini App).
  delete sig.factsSnapshot;
  if (Array.isArray(sig.series)) sig.series = downsampleSeries(sig.series, 90);
  return sig;
}

/** Обновить живую карточку: свежий MC/цена/ликвидность, риск «на сейчас», решение ИИ о выходе. */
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

  // Риск «на сейчас» считаем ДО решения о выходе — ИИ решает в том числе по нему.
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

  const decided = shouldExit(sig, now, cfg, risk ? { riskScore: risk.score, reason: `риск вырос до ${risk.score}/100` } : null);
  if (decided.exit) {
    await closeSignal({ state, sig, now, cfg, d, log, out, reason: decided.reason, note: decided.note });
    return;
  }

  const aiNote = aiHoldNote(sig, now, cfg, risk);
  sig.aiNote = aiNote;

  if (sig.msgId && typeof d?.edit === "function") {
    try {
      await d.edit(sig.msgId, formatLiveCard(sig, { risk, aiNote, now }));
      out.edited = (out.edited || 0) + 1;
    } catch (e) {
      log(`[track] не удалось обновить карточку $${sig.symbol}: ${e.message}`);
    }
  }
}

/**
 * Перед публикацией нового кола: закрыть активные (любого типа — и сигнал, и NARRATIVE KOL),
 * КРОМЕ тех, что уже дали пик ≥ keepActivePnlPct (по умолчанию +100%) — такие остаются в канале
 * и растут дальше (закрываются только на обвале/трейлинге/стопе).
 */
export async function prepareSlot({ state, now, cfg, d, log = defaultLog, out = {} }) {
  const keepPct = num(cfg?.results?.keepActivePnlPct ?? 100);
  const prevs = (state.signals || []).filter((s) => s.status === "active");
  for (const s of prevs) {
    // Не закрываем новым колом тех, кто в плюсе или уже дал пик ≥ keepPct:
    // пусть растут, пока не начнётся обвал (трейлинг/обвал за цикл) или стоп-лосс.
    const inProfit = num(s.lastPnlPct) > 0;
    if (num(s.maxPnlPct) >= keepPct || inProfit) {
      s.kept = true;
      out.kept = (out.kept || 0) + 1;
      log(
        `[track] $${s.symbol} держим дальше: сейчас ${round(num(s.lastPnlPct), 1)}%, пик ${Math.round(num(s.maxPnlPct))}% — не закрываю новым колом`
      );
      continue;
    }
    await closeSignal({ state, sig: s, now, cfg, d, log, out, reason: "new_signal", note: "новый сигнал (был в минусе)" });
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
    kept: false,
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
    series: num(rec.entryMc) > 0 ? [[now, Math.round(num(rec.entryMc))]] : [],
  };
  state.signals = Array.isArray(state.signals) ? state.signals : [];
  state.signals.unshift(sig);
  if (state.signals.length > 300) state.signals.length = 300;
  return sig;
}

/**
 * PNL сделки для итогов дня: берём ЛУЧШУЮ точку графика до ИТОГА (maxPnlPct), а если
 * токен вообще не рос (пик 0 %) — реальный минус на выходе. Так «общий PNL дня» считается
 * по максимуму, но убыточные сделки всё равно учитываются в минус.
 */
export function tradePeakPnl(s) {
  const peak = num(s.maxPnlPct);
  const exit = num(s.exitPnlPct ?? s.lastPnlPct);
  if (peak > 0) return peak;
  return Number.isFinite(exit) ? exit : 0;
}

/** Статистика дня UTC: общий PNL по лучшей точке графика + симуляция «старт 1 SOL, 100% в каждый кол». */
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
    const p = tradePeakPnl(s);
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
    pnlSum: round(pnlSum, 1), // сумма PNL по сделкам (справочно)
    avgPnl: total ? round(pnlSum / total, 1) : 0,
    best,
    worst,
    narrativeCount,
    startSol,
    balanceSol: round(bal, 3),
    balancePct: round((bal / startSol - 1) * 100, 1), // ОБЩИЙ PNL дня (как в «1 SOL → …»)
    compoundPct: round((bal / startSol - 1) * 100, 1),
    xs: round(bal / startSol, 2),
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
  // 3) в канале должен остаться только последний ИТОГ — добиваем «зависшие» (самолечение)
  await healResults({ state, d, log, out });
  return out;
}