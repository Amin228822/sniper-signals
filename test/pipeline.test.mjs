import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runScan } from "../src/pipeline.mjs";
import * as Dex from "../src/providers/dexscreener.mjs";
import * as Rug from "../src/providers/rugcheck.mjs";
import { loadSettings } from "../src/config.mjs";

const MINT = "Mint1111111111111111111111111111111111111111";
const WSOL = "So11111111111111111111111111111111111111112";
const now = Date.UTC(2026, 0, 2, 12, 0, 0);
const CREATED = now - 4 * 3_600_000;

const RUG_REPORT = {
  token: { supply: 1_000_000_000_000_000, decimals: 6, mintAuthority: null, freezeAuthority: null },
  tokenMeta: { symbol: "TST", name: "Test" },
  creator: "CREATOR",
  creatorBalance: 5_000_000_000_000,
  totalHolders: 450,
  knownAccounts: { LPOWNER: { type: "AMM", name: "Raydium Pool" } },
  topHolders: [
    { owner: "LPOWNER", pct: 20, insider: false },
    { owner: "W1", pct: 10, insider: false },
    { owner: "W2", pct: 5, insider: true },
    { owner: "W3", pct: 3, insider: false },
  ],
  graphInsidersDetected: 1,
  markets: [{ lp: { lpLockedPct: 99.5, quoteUSD: 10_000, baseUSD: 2_000 } }],
  risks: [],
  score_normalised: 20,
};

const TRADES = [
  { user: "W1", side: "buy", sol: 2, at: now - 60_000, tokens: 1000 },
  { user: "W2", side: "buy", sol: 0.1, at: now - 30_000, tokens: 50 },
  { user: "W3", side: "sell", sol: 0.1, at: now - 20_000, tokens: 50 },
];

function tmpState() {
  return path.join(mkdtempSync(path.join(os.tmpdir(), "sniper-signals-")), "state.json");
}

function fakes({ trades = TRADES, rugReport = RUG_REPORT } = {}) {
  const sent = [];
  const deps = {
    pump: {
      listRecentCoins: async () => [{ mint: MINT, symbol: "TST", name: "Test", createdMs: CREATED }],
      getCoin: async () => ({
        mint: MINT,
        symbol: "TST",
        name: "Test",
        createdMs: CREATED,
        mcUsd: 85_000,
        vSol: 10,
        replies: 40,
        twitter: "https://x.com/t",
        bondingCurve: "CURVE",
        creator: "CREATOR",
      }),
    },
    gecko: { getNewPools: async () => [] },
    dex: {
      ...Dex,
      getTopBoosts: async () => [],
      getLatestProfiles: async () => [],
      getPairs: async (mints) => {
        const m = new Map();
        for (const mint of mints) {
          if (mint === WSOL) m.set(WSOL, { priceUsd: "200", liquidity: { usd: 1_000_000_000 } });
          if (mint === MINT) {
            m.set(MINT, {
              baseToken: { address: MINT, symbol: "TST", name: "Test" },
              priceUsd: "0.001",
              marketCap: 85_000,
              fdv: 85_000,
              liquidity: { usd: 12_000 },
              volume: { m5: 5_000, m15: 9_000, h1: 30_000 },
              txns: { m5: { buys: 30, sells: 10 }, m15: { buys: 60, sells: 20 }, h1: { buys: 100, sells: 50 } },
              pairCreatedAt: CREATED,
              info: { socials: [], websites: [] },
            });
          }
        }
        return m;
      },
    },
    rug: { ...Rug, getReport: async () => rugReport },
    rpc: { countTokenAccounts: async () => null },
    trades: async () => ({ trades, src: trades ? "pump" : "none" }),
    axiom: async () => null,
    ai: async () => null,
    send: async (html) => {
      sent.push(html);
      return { message_id: 42 };
    },
  };
  return { deps, sent };
}

const quiet = () => {};

test("полный цикл: находит токен, считает факторы и публикует сообщение", async () => {
  const { deps, sent } = fakes();
  const statePath = tmpState();
  const report = await runScan({ now, dryRun: false, statePath, deps, settings: loadSettings(), log: quiet });
  assert.equal(report.deep, 1);
  assert.equal(report.published.length, 1);
  assert.equal(report.published[0].msgId, 42);
  assert.equal(sent.length, 1);
  const html = sent[0];
  assert.match(html, /<b>ALERT: \$TST \(SOL\)<\/b>/);
  assert.match(html, /👁 3 наблюдают/);
  assert.match(html, /MC: \$85k \| Liq: \$12k \(Liq\/MC 14\.1%\) \| возраст: 4ч/);
  assert.match(html, /Холдеры: 450 \| Топ-10 \(Adjusted\): 18%/);
  assert.match(html, /Активность: 1 кит · 0 инфлюенсеров зашли \| Organic 100%/);
  assert.match(html, /🔗 Sync: Social \d+ \| On-chain \d+ → <b>HIGH<\/b>/);
  assert.match(html, /AI Risk Score: <b>\d+\/100<\/b> \(low\)/);
  assert.match(html, /Bundle\/Cluster: 1 кошелёк \(5% supply\)/);
  assert.match(html, /Вердикт: <b>покупать — да<\/b>/);
  assert.match(html, /Данные: DexScreener · pump\.fun · RugCheck/);
  assert.ok(!html.includes("Discover"));

  const st = JSON.parse(readFileSync(statePath, "utf8"));
  assert.equal(st.published.length, 1);
  assert.equal(st.published[0].mint, MINT);
  assert.equal(st.day.count, 1);
});

test("повторный запуск не публикует тот же токен дважды", async () => {
  const { deps, sent } = fakes();
  const statePath = tmpState();
  const s = loadSettings();
  await runScan({ now, dryRun: false, statePath, deps, settings: s, log: quiet });
  const second = await runScan({ now: now + 15 * 60_000, dryRun: false, statePath, deps, settings: s, log: quiet });
  assert.equal(second.published.length, 0);
  assert.equal(sent.length, 1);
});

test("квота maxPerDay блокирует публикацию", async () => {
  const { deps, sent } = fakes();
  const statePath = tmpState();
  const s = loadSettings({ quota: { maxPerDay: 0 } });
  const report = await runScan({ now, dryRun: false, statePath, deps, settings: s, log: quiet });
  assert.equal(report.published.length, 0);
  assert.equal(sent.length, 0);
  assert.ok(report.skipped.some((x) => String(x.why).includes("quota")));
});

test("нет сделок → нет китов → сигнал не публикуется (данные не выдумываются)", async () => {
  const { deps, sent } = fakes({ trades: null });
  const statePath = tmpState();
  const report = await runScan({ now, dryRun: false, statePath, deps, settings: loadSettings(), log: quiet });
  assert.equal(report.published.length, 0);
  assert.equal(sent.length, 0);
  const skipped = report.skipped.find((x) => x.mint === MINT);
  assert.ok(skipped, "токен должен быть в skipped");
  assert.ok(skipped.why.some((w) => w.includes("сделках")));
});

test("dry-run печатает сообщение, но не отправляет и не помечает опубликованным", async () => {
  const { deps, sent } = fakes();
  const statePath = tmpState();
  const report = await runScan({ now, dryRun: true, statePath, deps, settings: loadSettings(), log: quiet });
  assert.equal(report.published.length, 1);
  assert.equal(report.published[0].dryRun, true);
  assert.equal(sent.length, 0);
  const st = JSON.parse(readFileSync(statePath, "utf8"));
  assert.equal(st.published.length, 0);
});
