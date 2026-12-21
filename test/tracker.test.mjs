import test from "node:test";
import assert from "node:assert/strict";
import * as Tracker from "../src/tracker.mjs";

const cfg = { results: { winPnlPct: 25, liveMinutes: 180 } };

function fakeD() {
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
      pairFor: async () => ({ mcUsd: 120_000, priceUsd: 0.01 }),
    },
  };
}

const rec = (over = {}) => ({
  mint: "Mint1111111111111111111111111111111111111111",
  symbol: "ONE",
  migrated: false,
  entryMc: 40_000,
  entryPrice: 0.001,
  msgId: 1,
  meta: { holders: 200, organicPct: 70, smartWallets: 2, riskScore: 30, verdict: "покупать — да" },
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

test("dayStats: плюсы/минусы, винрейт, суммарный и средний PNL, лучший/худший", () => {
  const signals = [
    { day: "2026-12-17", maxPnlPct: 120, symbol: "A" },
    { day: "2026-12-17", maxPnlPct: 25, symbol: "B" },
    { day: "2026-12-17", maxPnlPct: -40, symbol: "C", kind: "narrative" },
    { day: "2026-12-16", maxPnlPct: 300, symbol: "OLD" },
  ];
  const s = Tracker.dayStats(signals, "2026-12-17", 25);
  assert.equal(s.total, 3);
  assert.equal(s.wins, 2);
  assert.equal(s.losses, 1);
  assert.equal(s.winrate, 67);
  assert.equal(s.pnlSum, 105);
  assert.equal(s.avgPnl, 35);
  assert.equal(s.best.symbol, "A");
  assert.equal(s.worst.symbol, "C");
  assert.equal(s.narrativeCount, 1);
});

test("новый сигнал: прошлый становится ИТОГОМ с макс. PNL, старые итоги удаляются", async () => {
  const { calls, d } = fakeD();
  const state = { signals: [] };
  // старый-старый итог — должен быть удалён
  const old = Tracker.registerSignal({ state, now: 1, rec: rec({ mint: "OLDmint", symbol: "OLD", msgId: 10 }) });
  old.status = "closed";
  old.closedAt = 2;
  // прошлый активный сигнал доводим до +50%
  const prev = Tracker.registerSignal({ state, now: 1_000, rec: rec({ mint: "PREVmint", symbol: "PREV", msgId: 11 }) });
  Tracker.updatePeak(prev, { mc: 60_000, now: 2_000 });
  await Tracker.prepareSlot({ state, kind: "signal", now: 3_000, cfg, d, log: () => {} });

  assert.equal(prev.status, "closed");
  assert.equal(prev.maxPnlPct, 50);
  assert.equal(prev.win, true);
  const edit = calls.edit.find((e) => e.id === 11);
  assert.ok(edit, "прошлое сообщение отредактировано в ИТОГ");
  assert.match(edit.html, /ИТОГ: \$PREV/);
  assert.match(edit.html, /макс\. PNL <b>\+50%<\/b>/);
  assert.match(edit.html, /🟢 зачёт \(порог \+25%\)/);
  // старый итог удалён, последний (только что закрытый) — остался
  assert.deepEqual(calls.del, [10]);
});

test("trackCycle: живая карточка обновляется, после полуночи UTC — итоги дня и работа продолжается", async () => {
  const { calls, d } = fakeD();
  const state = { signals: [], daySummary: { date: "2026-12-17", at: 0 } };
  const day1 = Date.UTC(2026, 11, 17, 23, 0, 0);
  const sig = Tracker.registerSignal({ state, now: day1, rec: rec({ mint: "AAAmint", symbol: "AAA", msgId: 21 }) });

  // 23:10 — карточка обновляется (цена выросла до +200%)
  const t1 = await Tracker.trackCycle({ state, now: day1 + 10 * 60_000, cfg, d, log: () => {} });
  assert.equal(t1.edited, 1);
  const live = calls.edit.find((e) => e.id === 21);
  assert.match(live.html, /живая карточка/);
  assert.match(live.html, /максимум: <b>\+200%<\/b>/);
  assert.equal(sig.peakMc, 120_000);

  // 00:05 UTC следующих суток — закрытие активного, итоги дня, дальше работаем
  const day2 = Date.UTC(2026, 11, 18, 0, 5, 0);
  const t2 = await Tracker.trackCycle({ state, now: day2, cfg, d, log: () => {} });
  assert.equal(sig.status, "closed");
  assert.ok(t2.summary);
  assert.equal(t2.summary.date, "2026-12-17");
  assert.equal(t2.summary.total, 1);
  assert.equal(t2.summary.winrate, 100);
  assert.equal(t2.summary.pnlSum, 200);
  const summary = calls.send.find((h) => h.includes("ИТОГИ ДНЯ"));
  assert.ok(summary, "итоги дня отправлены");
  assert.match(summary, /ИТОГИ ДНЯ · 2026-12-17/);
  assert.match(summary, /Винрейт: <b>100%<\/b>/);
  assert.match(summary, /Суммарный макс\. PNL: <b>\+200%<\/b>/);
  assert.equal(state.daySummary.date, "2026-12-18");
  assert.equal(sig.keep, true, "последние сообщения дня остаются в архиве");

  // новый день: новый сигнал снова живёт карточкой
  const sig2 = Tracker.registerSignal({ state, now: day2 + 60_000, rec: rec({ mint: "BBBmint", symbol: "BBB", msgId: 31 }) });
  const t3 = await Tracker.trackCycle({ state, now: day2 + 120_000, cfg, d, log: () => {} });
  assert.equal(t3.edited, 1);
  assert.equal(t3.summary, null);
  assert.equal(sig2.status, "active");
});

test("prepareSlot: срочный (narrative) пост закрывается отдельно и не удаляется", async () => {
  const { calls, d } = fakeD();
  const state = { signals: [] };
  const narr = Tracker.registerSignal({ state, now: 1_000, rec: rec({ mint: "NARmint", symbol: "NAR", kind: "narrative", keyword: "AI", msgId: 41 }) });
  assert.equal(narr.keep, true);
  const prev = Tracker.registerSignal({ state, now: 1_000, rec: rec({ mint: "PREVmint", symbol: "PREV", msgId: 42 }) });
  await Tracker.prepareSlot({ state, kind: "signal", now: 2_000, cfg, d, log: () => {} });
  assert.equal(prev.status, "closed");
  assert.equal(narr.status, "active", "срочный пост не закрывается обычным сигналом");
  assert.equal(calls.del.length, 0);
});