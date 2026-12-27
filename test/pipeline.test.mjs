import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runScan, passesFilters } from "../src/pipeline.mjs";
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

/**
 * «Живой» токен: 3 ранних покупателя (купили в первые минуты и держат) +
 * активные торги в последний час от 14 разных кошельков (кит W1 на 1.2 SOL).
 */
function liveTrades() {
  const t = [
    { user: "EARLY1", side: "buy", sol: 1.0, at: CREATED + 60_000, tokens: 1000 },
    { user: "EARLY2", side: "buy", sol: 0.8, at: CREATED + 90_000, tokens: 800 },
    { user: "EARLY3", side: "buy", sol: 0.5, at: CREATED + 2 * 60_000, tokens: 500 },
    { user: "W1", side: "buy", sol: 1.2, at: now - 60_000, tokens: 100 },
  ];
  for (let k = 2; k <= 13; k++) t.push({ user: `W${k}`, side: "buy", sol: 0.25, at: now - k * 60_000, tokens: 20 });
  t.push({ user: "SELLER", side: "sell", sol: 0.1, at: now - 30_000, tokens: 20 });
  return t;
}
const TRADES = liveTrades();

function tmpState() {
  return path.join(mkdtempSync(path.join(os.tmpdir(), "sniper-signals-")), "state.json");
}

function fakes({ trades = TRADES, rugReport = RUG_REPORT, pairExtra = {} } = {}) {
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
              ...pairExtra,
            });
          }
        }
        return m;
      },
    },
    rug: { ...Rug, getReport: async () => rugReport },
    rpc: { countTokenAccounts: async () => null },
    trades: async () => ({ trades, src: trades ? "pump" : "none" }),
    freshWallets: async () => ({ pct: 10, fresh: 1, sampled: 6 }),
    edit: async () => true,
    del: async () => true,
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
  assert.match(html, /🚨 <b>\$TST<\/b> · Solana/);
  assert.match(html, /· 🟢 Bonding curve/);
  assert.match(html, /• MC: <b>\$85k<\/b>/);
  assert.match(html, /• Ликвидность: \$12k · 14\.1% от MC/);
  assert.match(html, /• Возраст: 4ч/);
  assert.match(html, /• Всего: 450/);
  assert.match(html, /• Топ-10 держателей \(без пула\): 18%/);
  assert.match(html, /• Киты: 1 \(держат 1 · продают 0\)/);
  assert.match(html, /• Инфлюенсеры \(KOL\): 0 \(держат 0 · продают 0\)/);
  assert.match(html, /• Ранние покупатели \(держат\): 3/);
  assert.match(html, /• Organic volume: 100%/);
  assert.match(html, /• кошельков 14 · сделок\/кошелёк 1 · топ-кошелёк 27\.9% объёма/);
  assert.match(html, /• Свежие кошельки \(новые, без истории\): 10%/);
  assert.match(html, /→ <b>HIGH<\/b>/);
  assert.match(html, /• 👁 Наблюдают за 5 мин: 6/);
  assert.match(html, /AI Risk Score: <b>\d+\/100<\/b> · (низкий|умеренный|повышенный|высокий)/);
  assert.match(html, /• Бандлы\/кластеры: 1 кошелёк \(5% supply\)/);
  assert.ok(!html.includes("Вердикт"), "строки «Вердикт: покупать — да» больше нет");
  assert.match(html, new RegExp(`📜 Контракт \\(CA\\): <code>${MINT}</code>`));
  assert.ok(!html.includes("Данные:"), "строки «Данные: …» в карточке больше нет");
  assert.match(html, /🆕 новый кол/);
  assert.ok(!html.includes("Discover"));
  assert.equal(report.published[0].kind, "signal");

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

test("дедупликация: если минт уже выходил за сутки (есть в state.signals) — второй пост не уходит", async () => {
  const { writeFileSync } = await import("node:fs");
  const { deps, sent } = fakes();
  const statePath = tmpState();
  // симулируем, что этот минт уже публиковался час назад (старая версия состояния без published)
  writeFileSync(
    statePath,
    JSON.stringify({
      daySummary: { date: "2026-01-02", at: 0 },
      signals: [{ mint: MINT, symbol: "TST", kind: "signal", status: "closed", at: now - 3_600_000, day: "2026-01-02", msgId: 5 }],
    }),
    "utf8"
  );
  const report = await runScan({ now, dryRun: false, statePath, deps, settings: loadSettings(), log: quiet });
  assert.equal(report.published.length, 0);
  assert.equal(sent.length, 0);
  assert.ok(report.skipped.some((x) => x.why === "dedupe"), "должен сработать dedupe");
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

test("MC-коридор: мигрировавший токен с MC > $60k отсеивается лёгким фильтром", async () => {
  const { deps, sent } = fakes({ pairExtra: { dexId: "pumpswap" } });
  const statePath = tmpState();
  const report = await runScan({ now, dryRun: false, statePath, deps, settings: loadSettings(), log: quiet });
  assert.equal(report.published.length, 0);
  assert.equal(sent.length, 0);
  const st = JSON.parse(readFileSync(statePath, "utf8"));
  assert.match(st.tracked[MINT].lastSkip, /MC>max/);
});

test("MC-коридор: токен на bonding curve с MC $70k ещё проходит", async () => {
  const { deps, sent } = fakes({ pairExtra: { dexId: "pumpfun", marketCap: 70_000, fdv: 70_000 } });
  const statePath = tmpState();
  const report = await runScan({ now, dryRun: false, statePath, deps, settings: loadSettings(), log: quiet });
  assert.equal(report.published.length, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /· 🟢 Bonding curve/);
});

test("MC-коридор: токен ниже $17k не публикуется", async () => {
  const { deps, sent } = fakes({ pairExtra: { marketCap: 12_000, fdv: 12_000 } });
  const statePath = tmpState();
  const report = await runScan({ now, dryRun: false, statePath, deps, settings: loadSettings(), log: quiet });
  assert.equal(report.published.length, 0);
  assert.equal(sent.length, 0);
  const st = JSON.parse(readFileSync(statePath, "utf8"));
  assert.match(st.tracked[MINT].lastSkip, /MC<min/);
});

test("passesFilters: правило «не мигрировал ИЛИ MC ≤ maxMcUsd»", () => {
  const fl = loadSettings().filters;
  assert.equal(fl.minMcUsd, 17_000);
  assert.equal(fl.maxMcUsd, 60_000);
  const base = {
    ageMin: 60,
    mcUsd: 50_000,
    liqUsd: 9_000,
    liqMcPct: 18,
    holders: 200,
    top10AdjustedPct: 20,
    bundlePct: 1,
    organicPct: 80,
    whales: 2,
    vol: { m5: 500 },
    sync: "HIGH",
    migrated: false,
  };
  const risk = { score: 10, hardBlock: false, verdict: "покупать — да" };
  assert.equal(passesFilters(base, risk, fl).ok, true);
  // на bonding curve можно и выше $60k (миграция у pump.fun ~$65–70k)
  assert.equal(passesFilters({ ...base, mcUsd: 70_000, migrated: false }, risk, fl).ok, true);
  // мигрировавший токен — только до $60k
  const migrated = passesFilters({ ...base, mcUsd: 70_000, migrated: true }, risk, fl);
  assert.equal(migrated.ok, false);
  assert.ok(migrated.fail.some((x) => x.includes("уже мигрировал")));
  assert.equal(passesFilters({ ...base, mcUsd: 59_000, migrated: true }, risk, fl).ok, true);
  // нижняя граница и защитный потолок для кривой
  assert.equal(passesFilters({ ...base, mcUsd: 15_000 }, risk, fl).ok, false);
  assert.equal(passesFilters({ ...base, mcUsd: 120_000, migrated: false }, risk, fl).ok, false);
});
