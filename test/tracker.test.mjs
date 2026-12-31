import test from "node:test";
import assert from "node:assert/strict";
import * as Tracker from "../src/tracker.mjs";

const cfg = {
  results: {
    holdMinMinutes: 30,
    holdBaseMinutes: 50,
    holdExtendedMinutes: 180,
    extendMinPnlPct: 30,
    trailingStopFromPeakPct: 35,
    crashOneCyclePct: 30,
    stopLossPct: 30,
    keepActivePnlPct: 100,
    aiExitRiskScore: 60,
    dayStartSol: 1,
  },
};

function fakeD(pair = { mcUsd: 120_000, priceUsd: 0.01, liqUsd: 20_000, priceChange1h: 15 }) {
  const calls = { send: [], edit: [], del: [] };
  return {
    calls,
    d: {
      send: async (html) => {
        calls.send.push(html);
        return { message_id: 100 + calls.send.length };
      },
      edit: async (id, html) => {
        calls.edit.push({ id, html });
        return true;
      },
      del: async (id) => {
        calls.del.push(id);
        return true;
      },
      pairFor: async () => pair,
    },
  };
}

const MINT = "Mint1111111111111111111111111111111111111111";
const SNAP = {
  mcUsd: 40_000, liqUsd: 12_000, liqMcPct: 30, ageMin: 40, holders: 500, top10AdjustedPct: 15,
  bundlePct: 1, creatorPct: 1, organicPct: 70, freshWalletsPct: 10,
  whales: 2, whalesHolding: 2, whalesSelling: 0, smartBuyers: 1, smartHolding: 1, smartSelling: 0,
  lpLockedPct: 95, sync: "HIGH", priceChange1h: 10, mintAuthority: null, freezeAuthority: null,
};

const rec = (over = {}) => ({
  mint: MINT,
  symbol: "ONE",
  name: "One",
  migrated: false,
  entryMc: 40_000,
  entryPrice: 0.001,
  msgId: 1,
  factsSnapshot: SNAP,
  meta: { holders: 200, organicPct: 70, freshWalletsPct: 10, whales: 2, whalesHolding: 2, whalesSelling: 0, kols: 0, smartBuyers: 1 },
  ...over,
});

test("updatePeak: PNL сейчас и максимум (максимум не снижается)", () => {
  const sig = Tracker.registerSignal({ state: { signals: [] }, now: 1000, rec: rec() });
  Tracker.updatePeak(sig, { mc: 60_000, price: 0.002, now: 2000 });
  assert.equal(sig.maxPnlPct, 50);
  assert.equal(sig.lastPnlPct, 50);
  Tracker.updatePeak(sig, { mc: 30_000, now: 3000 });
  assert.equal(sig.maxPnlPct, 50);
  assert.equal(sig.lastPnlPct, -25);
  assert.equal(sig.peakMc, 60_000);
});

test("shouldExit: не раньше 30 мин; время 50м; откат от пика; обвал за цикл; продление при росте", () => {
  const t0 = 1_000_000;
  const base = () => Tracker.registerSignal({ state: { signals: [] }, now: t0, rec: rec() });

  // до 30 минут не выходим даже при обвале
  const s0 = base();
  Tracker.updatePeak(s0, { mc: 60_000, now: t0 + 10 * 60_000 });
  s0.prevMc = 60_000;
  Tracker.updatePeak(s0, { mc: 20_000, now: t0 + 15 * 60_000 });
  assert.equal(Tracker.shouldExit(s0, t0 + 15 * 60_000, cfg).exit, false);

  // ровно по времени (50 мин) — выход
  const s1 = base();
  const d1 = Tracker.shouldExit(s1, t0 + 50 * 60_000, cfg);
  assert.equal(d1.exit, true);
  assert.equal(d1.reason, "time");
  assert.match(d1.note, /50м/);

  // откат от пика ≥ 35% после 30 мин
  const s2 = base();
  s2.peakMc = 60_000;
  s2.maxPnlPct = 50;
  s2.lastMc = 35_000;
  s2.prevMc = 45_000;
  const d2 = Tracker.shouldExit(s2, t0 + 40 * 60_000, cfg);
  assert.equal(d2.exit, true);
  assert.equal(d2.reason, "trail");
  assert.match(d2.note, /откат от пика/);

  // обвал за один цикл ≥ 30% (даже если пик невысокий)
  const s3 = base();
  s3.peakMc = 50_000;
  s3.lastMc = 30_000;
  s3.prevMc = 50_000;
  const d3 = Tracker.shouldExit(s3, t0 + 35 * 60_000, cfg);
  assert.equal(d3.exit, true);
  assert.equal(d3.reason, "crash");

  // монета росла (maxPnl ≥ 30) → держим дольше 50 мин, но не больше 180
  const s4 = base();
  s4.peakMc = 60_000;
  s4.maxPnlPct = 50;
  s4.lastMc = 60_000;
  s4.prevMc = 60_000;
  assert.equal(Tracker.shouldExit(s4, t0 + 60 * 60_000, cfg).exit, false);
  assert.equal(s4.extended, true);
  const d4 = Tracker.shouldExit(s4, t0 + 181 * 60_000, cfg);
  assert.equal(d4.exit, true);
  assert.equal(d4.reason, "time");
});

test("shouldExit: стоп-лосс −30% (в минус только на −30%), ИИ-риск и «растёт дальше» (≥ +100%)", () => {
  const t0 = 2_000_000;
  const base = () => Tracker.registerSignal({ state: { signals: [] }, now: t0, rec: rec() });

  // −25% — ещё держим (по времени не закрываем, даём восстановиться)
  const s1 = base();
  s1.lastMc = 30_000; // entry 40k → −25%
  Tracker.updatePeak(s1, { mc: 30_000, now: t0 + 60 * 60_000 });
  assert.equal(s1.lastPnlPct, -25);
  const r1 = Tracker.shouldExit(s1, t0 + 60 * 60_000, cfg);
  assert.equal(r1.exit, false, "при −25% не выходим по времени — ждём до 180м или стопа");

  // −35% — стоп-лосс (ИИ фиксирует убыток, пока не поздно)
  const s2 = base();
  Tracker.updatePeak(s2, { mc: 26_000, now: t0 + 40 * 60_000 }); // −35%
  const r2 = Tracker.shouldExit(s2, t0 + 40 * 60_000, cfg);
  assert.equal(r2.exit, true);
  assert.equal(r2.reason, "stop");
  assert.match(r2.note, /стоп-лосс/);

  // ИИ: риск «на сейчас» ≥ 60 → выход с причиной
  const s3 = base();
  s3.lastMc = 44_000; // +10%
  Tracker.updatePeak(s3, { mc: 44_000, now: t0 + 35 * 60_000 });
  const r3 = Tracker.shouldExit(s3, t0 + 35 * 60_000, cfg, { riskScore: 72 });
  assert.equal(r3.exit, true);
  assert.equal(r3.reason, "ai");
  assert.match(r3.note, /ИИ: риск вырос до 72\/100/);

  // «Растёт дальше»: пик ≥ +100% → по времени не выходим вообще
  const s4 = base();
  s4.peakMc = 80_000;
  s4.maxPnlPct = 100;
  s4.lastMc = 80_000;
  s4.prevMc = 80_000;
  const r4 = Tracker.shouldExit(s4, t0 + 600 * 60_000, cfg);
  assert.equal(r4.exit, false);
  assert.equal(s4.kept, true);
  // но обвал от пика всё равно закрывает (трейлинг −35%)
  s4.lastMc = 50_000;
  s4.prevMc = 78_000;
  const r5 = Tracker.shouldExit(s4, t0 + 610 * 60_000, cfg);
  assert.equal(r5.exit, true);
  assert.ok(["trail", "crash"].includes(r5.reason), r5.reason);
});

test("новый сигнал: минусный прошлый кол закрывается (карточка удалена, ИТОГ, старый ИТОГ удалён)", async () => {
  const { calls, d } = fakeD();
  const state = { signals: [] };
  // старый ИТОГ (должен быть удалён при новом ИТОГе)
  state.signals.push({ mint: "OLDmint", symbol: "OLD", kind: "signal", status: "closed", closedAt: 1, at: 1, day: "2026-12-17", msgId: 10, msgDeleted: true, resultMsgId: 77, resultDeleted: false });
  // прошлый активный в минусе (−25%: 40k → 30k) → закрываем новым сигналом
  const prev = Tracker.registerSignal({ state, now: 1_000, rec: rec({ mint: "PREVmint", symbol: "PREV", msgId: 11 }) });
  Tracker.updatePeak(prev, { mc: 30_000, now: 2_000 });
  await Tracker.prepareSlot({ state, now: 3_000, cfg, d, log: () => {} });

  assert.equal(prev.status, "closed");
  assert.equal(prev.exitReason, "new_signal");
  assert.equal(prev.exitPnlPct, -25);
  assert.equal(prev.exitMc, 30_000);
  // удалены: карточка сигнала (11) и старый ИТОГ (77); затем отправлен новый ИТОГ
  assert.ok(calls.del.includes(11), "карточка сигнала удалена");
  assert.ok(calls.del.includes(77), "старый ИТОГ удалён");
  assert.equal(calls.send.length, 1);
  assert.match(calls.send[0], /^🔻 <b>ИТОГ: \$PREV<\/b> · PNL <b>−25%<\/b>/);
  assert.match(calls.send[0], /• Причина выхода: новый сигнал/);
  assert.equal(prev.resultMsgId, 101);
});

test("новый кол НЕ закрывает прибыльный прошлый кол (он в плюсе) — карточка остаётся", async () => {
  const { calls, d } = fakeD();
  const state = { signals: [] };
  const prev = Tracker.registerSignal({ state, now: 1_000, rec: rec({ mint: "PREVmint", symbol: "PREV", msgId: 11 }) });
  Tracker.updatePeak(prev, { mc: 44_000, now: 2_000 }); // +10% — в плюсе
  const out = {};
  await Tracker.prepareSlot({ state, now: 3_000, cfg, d, log: () => {}, out });
  assert.equal(prev.status, "active", "прибыльный кол не закрывается новым сигналом");
  assert.equal(prev.kept, true);
  assert.equal(out.kept, 1);
  assert.equal(calls.send.length, 0, "ИТОГ не отправляется");
  assert.ok(!calls.del.includes(11), "карточка остаётся в канале");
});

test("trackCycle: живая карточка с риском «на сейчас», выход по правилам, старый ИТОГ удаляется", async () => {
  const { calls, d } = fakeD({ mcUsd: 50_000, priceUsd: 0.0012, liqUsd: 15_000, priceChange1h: 12 });
  const t0 = Date.UTC(2026, 11, 17, 12, 0, 0);
  const state = { signals: [], daySummary: { date: "2026-12-17", at: 0 } };
  const sig = Tracker.registerSignal({ state, now: t0, rec: rec({ msgId: 21 }) });

  // +10 минут: цена выросла до MC 50k (+25%) — карточка обновилась
  const r1 = await Tracker.trackCycle({ state, now: t0 + 10 * 60_000, cfg, d, log: () => {} });
  assert.equal(r1.edited, 1);
  assert.equal(sig.peakMc, 50_000);
  assert.match(calls.edit[0].html, /живая карточка · обновляется каждые 3–4 минуты/);
  assert.match(calls.edit[0].html, /🧠 ИИ: держим/);
  assert.match(calls.edit[0].html, /ИИ-анализ сейчас/);
  assert.match(calls.edit[0].html, /PNL сейчас: <b>\+25%<\/b>/);

  // +45 минут: цена обвалилась до MC 30k (prev 50k → обвал 40% за цикл) → выход crash
  d.pairFor = async () => ({ mcUsd: 30_000, priceUsd: 0.0007, liqUsd: 9_000, priceChange1h: -20 });
  const r2 = await Tracker.trackCycle({ state, now: t0 + 45 * 60_000, cfg, d, log: () => {} });
  assert.equal(sig.status, "closed");
  assert.equal(sig.exitReason, "crash");
  assert.equal(sig.exitPnlPct, -25);
  assert.ok(calls.del.includes(21), "карточка сигнала удалена");
  assert.ok(calls.send.some((h) => /^🔻 <b>ИТОГ: \$ONE<\/b> · PNL <b>−25%<\/b>/.test(h)));
  assert.equal(r2.closed, 1);
});

test("dayStats: PNL на выходе, винрейт, лучший/худший и симуляция 1 SOL (компаунд по порядку)", () => {
  const signals = [
    { day: "2026-12-17", exitPnlPct: 100, symbol: "A", at: 1 },
    { day: "2026-12-17", exitPnlPct: -50, symbol: "B", at: 2, kind: "narrative" },
    { day: "2026-12-17", exitPnlPct: 25, symbol: "C", at: 3 },
    { day: "2026-12-16", exitPnlPct: 300, symbol: "OLD", at: 0 },
  ];
  const s = Tracker.dayStats(signals, "2026-12-17", cfg);
  assert.equal(s.total, 3);
  assert.equal(s.wins, 2);
  assert.equal(s.losses, 1);
  assert.equal(s.winrate, 67);
  assert.equal(s.pnlSum, 75);
  assert.equal(s.avgPnl, 25);
  assert.equal(s.best.symbol, "A");
  assert.equal(s.worst.symbol, "B");
  assert.equal(s.narrativeCount, 1);
  // 1 SOL → ×2 → ×0.5 → ×1.25 = 1.25 SOL (+25%)
  assert.equal(s.balanceSol, 1.25);
  assert.equal(s.balancePct, 25);
  assert.equal(s.xs, 1.25, "иксы = баланс / старт");
  // полный слив одного сигнала обнуляет баланс
  const zero = Tracker.dayStats(
    [{ day: "2026-12-17", exitPnlPct: -100, symbol: "Z", at: 1 }, { day: "2026-12-17", exitPnlPct: 500, symbol: "Y", at: 2 }],
    "2026-12-17",
    cfg
  );
  assert.equal(zero.balanceSol, 0);
});

test("dayStats: ОБЩИЙ PNL по лучшей точке графика (maxPnlPct), минусы тоже считаются", () => {
  const signals = [
    { day: "2026-12-17", symbol: "A", at: 1, maxPnlPct: 200, exitPnlPct: 80 }, // в плюсе, но вышли раньше пика → берём пик
    { day: "2026-12-17", symbol: "B", at: 2, maxPnlPct: 0, exitPnlPct: -40 }, // не росла → реальный минус
    { day: "2026-12-17", symbol: "C", at: 3, maxPnlPct: 0, exitPnlPct: 0 },
  ];
  const s = Tracker.dayStats(signals, "2026-12-17", cfg);
  assert.equal(s.total, 3);
  assert.equal(s.wins, 1);
  assert.equal(s.losses, 2);
  assert.equal(s.pnlSum, 160, "200 + (−40) + 0");
  assert.equal(s.best.symbol, "A");
  assert.equal(s.best.exitPnlPct, 200);
  assert.equal(s.worst.symbol, "B");
  assert.equal(s.worst.exitPnlPct, -40);
  // 1 SOL → ×3 (A) → ×0.6 (B) → ×1 (C) = 1.8 SOL, иксы 1.8
  assert.equal(s.balanceSol, 1.8);
  assert.equal(s.xs, 1.8);
  // одиночный пик +100% = ×2
  const one = Tracker.dayStats([{ day: "2026-12-17", symbol: "X", at: 1, maxPnlPct: 100, exitPnlPct: -10 }], "2026-12-17", cfg);
  assert.equal(one.pnlSum, 100);
  assert.equal(one.balanceSol, 2);
  assert.equal(one.xs, 2);
});

test("trackCycle: смена дня UTC — тихое закрытие, ИТОГИ ДНЯ, удаление всех сигналов/итогов дня", async () => {
  const { calls, d } = fakeD();
  const day1 = Date.UTC(2026, 11, 17, 23, 0, 0);
  const state = { signals: [], daySummary: { date: "2026-12-17", at: 0 } };
  const sigA = Tracker.registerSignal({ state, now: day1, rec: rec({ mint: "AAAmint", symbol: "AAA", msgId: 21 }) });
  // закрытый ранее сигнал дня B: карточка уже удалена, ИТОГ висит
  state.signals.push({
    mint: "BBBmint", symbol: "BBB", kind: "signal", status: "closed", at: day1 + 1000, closedAt: day1 + 2000,
    day: "2026-12-17", msgId: 22, msgDeleted: true, exitPnlPct: 40, resultMsgId: 23, resultDeleted: false,
    peakMc: 56000, maxPnlPct: 40, entryMc: 40000, meta: {},
  });

  const day2 = Date.UTC(2026, 11, 18, 0, 5, 0);
  const t2 = await Tracker.trackCycle({ state, now: day2, cfg, d, log: () => {} });
  assert.equal(sigA.status, "closed");
  assert.equal(sigA.exitReason, "day_end");
  assert.ok(t2.summary, "итоги дня посчитаны");
  assert.equal(t2.summary.date, "2026-12-17");
  assert.equal(t2.summary.total, 2);
  // отправлено только одно сообщение — ИТОГИ ДНЯ (никаких ИТОГов по сигналам при смене дня)
  assert.equal(calls.send.length, 1);
  const summary = calls.send[0];
  assert.match(summary, /^📊 <b>ИТОГИ ДНЯ · 2026-12-17 \(UTC\)<\/b>/);
  assert.match(summary, /Сигналов: <b>2<\/b>/);
  assert.match(summary, /1 SOL → /);
  // удалены все сообщения дня: карточка A (21) и ИТОГ B (23)
  assert.ok(calls.del.includes(21));
  assert.ok(calls.del.includes(23));
  assert.equal(state.daySummary.date, "2026-12-18");

  // повторный вызов в тот же день — сводка не дублируется
  const t3 = await Tracker.trackCycle({ state, now: day2 + 60_000, cfg, d, log: () => {} });
  assert.equal(t3.summary, null);
  assert.equal(calls.send.length, 1);
});

test("новый кол закрывает и NARRATIVE KOL тоже (в канале один ИТОГ + активные карточки)", async () => {
  const { calls, d } = fakeD();
  const state = { signals: [] };
  const narr = Tracker.registerSignal({ state, now: 1_000, rec: rec({ mint: "NARmint", symbol: "NAR", kind: "narrative", keyword: "AI", msgId: 41 }) });
  const prev = Tracker.registerSignal({ state, now: 1_000, rec: rec({ mint: "PREVmint", symbol: "PREV", msgId: 42 }) });
  await Tracker.prepareSlot({ state, now: 2_000, cfg, d, log: () => {} });
  assert.equal(prev.status, "closed");
  assert.equal(narr.status, "closed", "новый кол закрывает и нарратив — иначе в канале висели бы лишние карточки");
  assert.ok(calls.del.includes(41) && calls.del.includes(42));
  assert.ok(calls.send.some((h) => /^❗ <b>NARRATIVE KOL \| ИТОГ: \$NAR<\/b>/.test(h)));
});

test("prepareSlot: кол с пиком ≥ +100% остаётся в канале, остальные закрываются в ИТОГ", async () => {
  const { calls, d } = fakeD();
  const state = { signals: [] };
  const big = Tracker.registerSignal({ state, now: 1_000, rec: rec({ mint: "BIGmint", symbol: "BIG", msgId: 51 }) });
  Tracker.updatePeak(big, { mc: 120_000, now: 2_000 }); // +200%
  const small = Tracker.registerSignal({ state, now: 1_000, rec: rec({ mint: "SMLmint", symbol: "SML", msgId: 52 }) });
  Tracker.updatePeak(small, { mc: 30_000, now: 2_000 }); // −25% (в минусе) → закроется
  const out = {};
  await Tracker.prepareSlot({ state, now: 3_000, cfg, d, log: () => {}, out });

  assert.equal(big.status, "active", "пик ≥ +100% — держим дальше, карточка не удаляется");
  assert.equal(big.kept, true);
  assert.ok(!calls.del.includes(51), "карточка BIG остаётся в канале");
  assert.equal(out.kept, 1);

  // «растёт дальше» — тот же смысл: прибыльный кол остаётся, минусный закрывается

  assert.equal(small.status, "closed");
  assert.equal(small.exitReason, "new_signal");
  assert.ok(calls.del.includes(52), "карточка SML удалена");
  assert.equal(calls.send.length, 1, "ИТОГ только по закрытому SML");
});

test("живая карточка «растёт дальше»: пометка kept и ИИ-строка держим без лимита времени", async () => {
  const { calls, d } = fakeD({ mcUsd: 120_000, priceUsd: 0.003, liqUsd: 30_000, priceChange1h: 40 });
  const t0 = Date.UTC(2026, 11, 17, 12, 0, 0);
  const state = { signals: [], daySummary: { date: "2026-12-17", at: 0 } };
  const sig = Tracker.registerSignal({ state, now: t0, rec: rec({ msgId: 61 }) });
  sig.maxPnlPct = 150;
  sig.peakMc = 100_000;
  const r = await Tracker.trackCycle({ state, now: t0 + 200 * 60_000, cfg, d, log: () => {} });
  assert.equal(sig.status, "active", "≥ +100% по времени не закрываем");
  assert.equal(sig.kept, true);
  assert.ok(r.edited >= 1);
  const html = calls.edit[calls.edit.length - 1].html;
  assert.match(html, /🔥 <b>Растёт дальше<\/b>/);
  assert.match(html, /🧠 ИИ: держим без лимита времени/);
});

test("ряд MC (series): пишется при обновлении цены, у закрытой сделки прореживается; снапшот фактов удаляется", async () => {
  const { d } = fakeD();
  const state = { signals: [] };
  const sig = Tracker.registerSignal({ state, now: 1_000, rec: rec({ msgId: 71 }) });
  assert.equal(sig.series.length, 1, "стартовая точка — вход по MC");
  Tracker.updatePeak(sig, { mc: 45_000, now: 1_000 + 5 * 60_000 });
  Tracker.updatePeak(sig, { mc: 55_000, now: 1_000 + 10 * 60_000 });
  Tracker.updatePeak(sig, { mc: 30_000, now: 1_000 + 15 * 60_000 });
  assert.equal(sig.series.length, 4);
  assert.deepEqual(sig.series.map((p) => p[1]), [40_000, 45_000, 55_000, 30_000]);

  // закрытие: factsSnapshot выкидывается (state не пухнет), ряд остаётся
  await Tracker.closeSignal({ state, sig, now: 1_000 + 20 * 60_000, cfg, d, log: () => {}, out: {}, reason: "stop" });
  assert.equal(sig.factsSnapshot, undefined);
  assert.ok(Array.isArray(sig.series) && sig.series.length >= 2, "ряд MC сохранён для графика");
});

test("healResults: в канале остаётся только последний ИТОГ (лишние добиваются)", async () => {
  const { calls, d } = fakeD();
  const state = { signals: [] };
  state.signals.push(
    { mint: "A", symbol: "A", status: "closed", at: 1, closedAt: 10, resultMsgId: 501, resultDeleted: false },
    { mint: "B", symbol: "B", status: "closed", at: 2, closedAt: 20, resultMsgId: 502, resultDeleted: false },
    { mint: "C", symbol: "C", status: "closed", at: 3, closedAt: 30, resultMsgId: 503, resultDeleted: false }
  );
  const out = {};
  await Tracker.healResults({ state, d, log: () => {}, out });
  assert.ok(calls.del.includes(501), "старый ИТОГ #1 удалён");
  assert.ok(calls.del.includes(502), "старый ИТОГ #2 удалён");
  assert.ok(!calls.del.includes(503), "последний ИТОГ остаётся");
  assert.equal(out.deleted, 2);

  // повторный вызов — уже нечего удалять
  await Tracker.healResults({ state, d, log: () => {}, out });
  assert.equal(calls.del.length, 2);
});

test("healResults: добивает ИТОГ, помеченный удалённым, но реально висящий (ровно один раз)", async () => {
  const { calls, d } = fakeD();
  const state = { signals: [] };
  state.signals.push(
    { mint: "A", symbol: "A", status: "closed", at: 1, closedAt: 10, resultMsgId: 601, resultDeleted: true, resultVerified: false },
    { mint: "B", symbol: "B", status: "closed", at: 2, closedAt: 20, resultMsgId: 602, resultDeleted: false }
  );
  await Tracker.healResults({ state, d, log: () => {}, out: {} });
  assert.ok(calls.del.includes(601), "зависший ИТОГ добит");
  assert.equal(state.signals[0].resultVerified, true);
  assert.ok(!calls.del.includes(602), "последний ИТОГ не трогаем");

  const before = calls.del.length;
  await Tracker.healResults({ state, d, log: () => {}, out: {} });
  assert.equal(calls.del.length, before, "повторно не дёргаем Telegram");
});