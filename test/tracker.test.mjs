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

test("новый сигнал: карточка прошлого удаляется, публикуется ИТОГ с PNL на выходе, старый ИТОГ удаляется", async () => {
  const { calls, d } = fakeD();
  const state = { signals: [] };
  // старый ИТОГ (должен быть удалён при новом ИТОГе)
  state.signals.push({ mint: "OLDmint", symbol: "OLD", kind: "signal", status: "closed", closedAt: 1, at: 1, day: "2026-12-17", msgId: 10, msgDeleted: true, resultMsgId: 77, resultDeleted: false });
  // прошлый активный: доводим до +50%
  const prev = Tracker.registerSignal({ state, now: 1_000, rec: rec({ mint: "PREVmint", symbol: "PREV", msgId: 11 }) });
  Tracker.updatePeak(prev, { mc: 60_000, now: 2_000 });
  await Tracker.prepareSlot({ state, kind: "signal", now: 3_000, cfg, d, log: () => {} });

  assert.equal(prev.status, "closed");
  assert.equal(prev.exitReason, "new_signal");
  assert.equal(prev.exitPnlPct, 50);
  assert.equal(prev.exitMc, 60_000);
  // удалены: карточка сигнала (11) и старый ИТОГ (77); затем отправлен новый ИТОГ
  assert.ok(calls.del.includes(11), "карточка сигнала удалена");
  assert.ok(calls.del.includes(77), "старый ИТОГ удалён");
  assert.equal(calls.send.length, 1);
  assert.match(calls.send[0], /^✅ <b>ИТОГ: \$PREV<\/b> · PNL <b>\+50%<\/b>/);
  assert.match(calls.send[0], /• Причина выхода: новый сигнал/);
  assert.equal(prev.resultMsgId, 101);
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
  assert.match(calls.edit[0].html, /живая карточка · обновляется каждый цикл/);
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
  // полный слив одного сигнала обнуляет баланс
  const zero = Tracker.dayStats(
    [{ day: "2026-12-17", exitPnlPct: -100, symbol: "Z", at: 1 }, { day: "2026-12-17", exitPnlPct: 500, symbol: "Y", at: 2 }],
    "2026-12-17",
    cfg
  );
  assert.equal(zero.balanceSol, 0);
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

test("narrative закрывается отдельно от обычного сигнала", async () => {
  const { calls, d } = fakeD();
  const state = { signals: [] };
  const narr = Tracker.registerSignal({ state, now: 1_000, rec: rec({ mint: "NARmint", symbol: "NAR", kind: "narrative", keyword: "AI", msgId: 41 }) });
  const prev = Tracker.registerSignal({ state, now: 1_000, rec: rec({ mint: "PREVmint", symbol: "PREV", msgId: 42 }) });
  await Tracker.prepareSlot({ state, kind: "signal", now: 2_000, cfg, d, log: () => {} });
  assert.equal(prev.status, "closed");
  assert.equal(narr.status, "active", "narrative-пост не закрывается обычным сигналом");
  assert.ok(!calls.del.includes(41));
  // а закрытие narrative идёт своим prepareSlot и даёт свой ИТОГ
  await Tracker.prepareSlot({ state, kind: "narrative", now: 3_000, cfg, d, log: () => {} });
  assert.equal(narr.status, "closed");
  assert.ok(calls.send.some((h) => /^❗ <b>NARRATIVE KOL \| ИТОГ: \$NAR<\/b>/.test(h)));
});