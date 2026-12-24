import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { extractRug } from "../src/providers/rugcheck.mjs";
import { normalizePumpTrade } from "../src/providers/pumpfun.mjs";
import { parsePumpTradeTx, b58decode, PUMP_PROGRAM, normalizeGeckoTrade } from "../src/providers/trades.mjs";
import { computeWatchers, computeWhales, computeOrganic, computeSocialHeat, computeOnChainFlow, syncLevel, computeTraderProfile, pnlPct } from "../src/analysis/metrics.mjs";
import { tokensOf, findHotNarrative, hasKeyword } from "../src/analysis/narrative.mjs";
import { marketView, dataQuality, REQUIRED_FIELDS } from "../src/facts.mjs";
import { passesFilters } from "../src/pipeline.mjs";
import { riskScore } from "../src/analysis/risk.mjs";
import { DEFAULTS } from "../src/config.mjs";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58encode(buf) {
  let n = buf.length ? BigInt("0x" + buf.toString("hex")) : 0n;
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of buf) {
    if (b === 0) out = "1" + out;
    else break;
  }
  return out || "1";
}

const disc = (name) => crypto.createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);

test("extractRug: топ-10 adjusted исключает LP/пулы, bundle = insider-холдеры", () => {
  const report = {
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
    risks: [{ name: "Low Liquidity", level: "warn", value: "5%", description: "x", score: 300 }],
    score_normalised: 34,
  };
  const r = extractRug(report);
  assert.equal(r.holders, 450);
  assert.equal(r.top10AdjustedPct, 18);
  assert.equal(r.top10RawPct, 38);
  assert.equal(r.bundleWallets, 1);
  assert.equal(r.bundlePct, 5);
  assert.equal(r.creatorPct, 0.5);
  assert.equal(r.lpLockedPct, 99.5);
  assert.equal(r.marketLiquidityUsd, 12_000);
  assert.equal(r.mintAuthority, null);
  assert.equal(r.freezeAuthority, null);
  assert.equal(r.score, 34);
  assert.equal(r.risks[0].name, "Low Liquidity");
  assert.equal(extractRug(null), null);
});

test("normalizePumpTrade: лампорты → SOL, сторона buy/sell, время", () => {
  const now = 1_700_000_000_000;
  const buy = normalizePumpTrade({ user: "U1", tx_type: "buy", sol_amount: 500_000_000, token_amount: 1_500_000_000, timestamp: 1_700_000_000 }, { now });
  assert.equal(buy.user, "U1");
  assert.equal(buy.side, "buy");
  assert.equal(buy.sol, 0.5);
  assert.equal(buy.tokens, 1500);
  assert.equal(buy.at, 1_700_000_000_000);
  const sell = normalizePumpTrade({ userAddress: "U2", txType: "sell", solAmount: 0.25 }, { now });
  assert.equal(sell.side, "sell");
  assert.equal(sell.sol, 0.25);
  assert.equal(sell.at, now);
  assert.equal(normalizePumpTrade({ side: "buy" }), null);
});

test("parsePumpTradeTx: разбирает инструкцию pump.fun buy и считает SOL из балансов", () => {
  const user = "User1111111111111111111111111111111111111111";
  const accs = Array.from({ length: 12 }, (_, i) => `Acc${i}`.padEnd(44, "x"));
  accs[6] = user;
  const data = Buffer.alloc(24);
  disc("buy").copy(data, 0);
  data.writeBigUInt64LE(1_000_000_000n, 8); // 1000 токенов (6 знаков)
  data.writeBigUInt64LE(500_000_000n, 16); // maxSolCost 0.5 SOL
  const fee = 5_000;
  const spent = 500_000_000;
  const tx = {
    blockTime: 1_700_000_000,
    meta: { err: null, fee, preBalances: [2_000_000_000], postBalances: [2_000_000_000 - spent - fee] },
    transaction: {
      signatures: ["sig1"],
      message: { accountKeys: [{ pubkey: user }], instructions: [{ programId: PUMP_PROGRAM, data: b58encode(data), accounts: accs }] },
    },
  };
  const t = parsePumpTradeTx(tx);
  assert.equal(t.user, user);
  assert.equal(t.side, "buy");
  assert.equal(t.sol, 0.5);
  assert.equal(t.tokens, 1000);
  assert.equal(t.at, 1_700_000_000_000);
  assert.equal(t.sig, "sig1");
  assert.equal(t.src, "rpc");

  assert.equal(parsePumpTradeTx(null), null);
  assert.equal(parsePumpTradeTx({ meta: { err: { code: 1 } } }), null);
  const broken = { ...tx, transaction: { message: { accountKeys: [user], instructions: [{ programId: PUMP_PROGRAM, data: "not-base58!", accounts: accs }] } } };
  assert.equal(parsePumpTradeTx(broken), null);
});

test("b58decode: base58 ↔ байты", () => {
  const data = Buffer.from("hello-solana-vm", "utf8");
  assert.deepEqual(b58decode(b58encode(data)), data);
  assert.deepEqual(b58decode("1"), Buffer.from([0]));
});

test("computeWatchers: 👁 = уникальные кошельки за окно", () => {
  const now = 1_700_000_000_000;
  const trades = [
    { user: "A", side: "buy", sol: 0.5, at: now - 60_000 },
    { user: "A", side: "buy", sol: 0.4, at: now - 30_000 },
    { user: "B", side: "sell", sol: 0.2, at: now - 10_000 },
    { user: "C", side: "buy", sol: 0.1, at: now - 20 * 60_000 },
  ];
  const w = computeWatchers(trades, { windowMin: 5, now });
  assert.equal(w.watchers, 2);
  assert.equal(w.uniqueBuyers, 1);
  assert.equal(w.buys, 2);
  assert.equal(w.sells, 1);
  assert.equal(computeWatchers(null, { now }).watchers, null);
});

test("computeWhales: кит = крупная покупка или нетто-позиция; создатель и KOL отдельно", () => {
  const now = 1_700_000_000_000;
  const trades = [
    { user: "CREATOR", side: "buy", sol: 5, at: now - 1_000 },
    { user: "WHALE1", side: "buy", sol: 1.5, at: now - 2_000 },
    { user: "SMALL", side: "buy", sol: 0.3, at: now - 3_000 },
    { user: "SMALL", side: "buy", sol: 0.3, at: now - 2_500 },
    { user: "SMALL", side: "buy", sol: 3.0, at: now - 2_000 },
    { user: "KOL1", side: "buy", sol: 0.2, at: now - 4_000 },
    { user: "KOLSELL", side: "sell", sol: 0.4, at: now - 5_000 },
  ];
  const w = computeWhales(trades, { kol: new Set(["KOL1", "KOLSELL"]), tradeSol: 1, positionSol: 3, windowMin: 60, now, creator: "CREATOR" });
  assert.equal(w.whales, 2);
  assert.equal(w.kols, 1);
  assert.ok(!w.whaleWallets.includes("CREATOR"));
  assert.equal(w.whalesHolding, 2);
  assert.equal(w.whalesSelling, 0);
  assert.equal(w.kolsHolding, 1);
  assert.equal(computeWhales(null, { now }).whales, null);
});

test("computeWhales: держат / продают (sell ≥ 50% buy) и проверенные смарт-кошельки", () => {
  const now = 1_700_000_000_000;
  const trades = [
    { user: "HOLD", side: "buy", sol: 2, at: now - 5_000 }, // кит, держит
    { user: "SELL", side: "buy", sol: 2, at: now - 6_000 }, // кит, продал 60%
    { user: "SELL", side: "sell", sol: 1.2, at: now - 4_000 },
    { user: "SM1", side: "buy", sol: 0.3, at: now - 3_000 }, // смарт, держит
    { user: "SM2", side: "buy", sol: 0.4, at: now - 2_500 }, // смарт, продал ≥ 50%
    { user: "SM2", side: "sell", sol: 0.25, at: now - 2_000 },
  ];
  const w = computeWhales(trades, { smart: new Set(["SM1", "SM2"]), tradeSol: 1, positionSol: 3, windowMin: 60, now });
  assert.equal(w.whales, 2);
  assert.equal(w.whalesHolding, 1);
  assert.equal(w.whalesSelling, 1);
  assert.equal(w.smartBuyers, 2);
  assert.equal(w.smartHolding, 1);
  assert.equal(w.smartSelling, 1);
  assert.deepEqual(w.smartWallets.sort(), ["SM1", "SM2"]);
});

test("computeOrganic: объём создателя и «моющих» кошельков вычитается", () => {
  const now = 1_700_000_000_000;
  const trades = [
    { user: "CREATOR", side: "buy", sol: 1, at: now - 10_000 },
    { user: "W1", side: "buy", sol: 1, at: now - 9_000 },
    { user: "W2", side: "buy", sol: 1, at: now - 8_000 },
    { user: "WASH", side: "buy", sol: 0.5, at: now - 7_000 },
    { user: "WASH", side: "sell", sol: 0.5, at: now - 6_000 },
  ];
  const pct = computeOrganic(trades, { creator: "CREATOR", windowMin: 60, now });
  // органические: W1 + W2 = 2 SOL из 4 (создатель 1 + WASH 1) = 50%
  assert.equal(pct, 50);
  assert.equal(computeOrganic(null, { now }), null);
});

test("Social Heat / On-chain Flow / Sync", () => {
  assert.equal(computeSocialHeat({ boostsTotal: null, replies: null }).socialHeat, null);
  assert.equal(computeSocialHeat({ boostsTotal: 50, replies: 100, links: 3 }).socialHeat, 100);
  const flow = computeOnChainFlow({ market: { mcUsd: 100_000, vol: { m5: 15_000 }, txns: { buys5: 80, sells5: 0 } }, watchers: { uniqueBuyers: 60 } });
  assert.equal(flow.onChainFlow, 100);
  assert.equal(computeOnChainFlow({}).onChainFlow, null);
  assert.equal(syncLevel(95, 10).sync, "LOW");
  assert.equal(syncLevel(95, 10).flag, true);
  assert.equal(syncLevel(85, 60).sync, "HIGH");
  assert.equal(syncLevel(30, 70).sync, "MEDIUM");
  assert.equal(syncLevel(null, 60).sync, null);
});

test("marketView: цена, MC, Liq из кривой (vSol × цена SOL), возраст", () => {
  const now = 1_700_000_000_000;
  const m = marketView({
    pair: null,
    pumpCoin: { createdMs: now - 4 * 3_600_000, mcUsd: 85_000, vSol: 10, symbol: "TST", twitter: "https://x.com/t", website: "https://t.me/t" },
    solUsd: 1200,
    now,
  });
  assert.equal(m.ageMin, 240);
  assert.equal(m.mcUsd, 85_000);
  assert.equal(m.liqUsd, 12_000);
  assert.ok(Math.abs(m.liqMcPct - 14.1176) < 0.01);
  assert.equal(m.socialLinks, 2);
});

test("dataQuality и passesFilters: без обязательных данных или китов сигнал не публикуется", () => {
  const goodFacts = {
    mcUsd: 85_000,
    liqUsd: 12_000,
    liqMcPct: 14.1,
    ageMin: 240,
    holders: 450,
    top10AdjustedPct: 18,
    bundlePct: 2,
    organicPct: 72,
    whales: 3,
    vol: { m5: 5_000 },
    sync: "HIGH",
    lpLockedPct: 95,
    mintAuthority: null,
    freezeAuthority: null,
  };
  assert.equal(REQUIRED_FIELDS.includes("whales"), true);
  assert.equal(dataQuality(goodFacts).ok, true);
  assert.equal(dataQuality({ ...goodFacts, whales: null }).ok, false);
  assert.equal(passesFilters(goodFacts, riskScore(goodFacts), DEFAULTS.filters).ok, true);

  const noWhales = passesFilters({ ...goodFacts, whales: null }, riskScore({ ...goodFacts, whales: null }), DEFAULTS.filters);
  assert.equal(noWhales.ok, false);
  assert.ok(noWhales.fail.some((x) => x.includes("нет данных")));

  const weak = { ...goodFacts, mcUsd: 10_000, holders: 50, liqMcPct: 3 };
  const low = passesFilters(weak, riskScore(weak), DEFAULTS.filters);
  assert.equal(low.ok, false);
  assert.ok(low.fail.length >= 3);
});

test("normalizeGeckoTrade: buy/sell, SOL из volume_in_usd / цена SOL, время", () => {
  const now = 1_700_000_000_000;
  const buy = normalizeGeckoTrade(
    {
      tx_from_address: "WALLET1",
      kind: "buy",
      volume_in_usd: 500,
      from_token_amount: "0",
      to_token_amount: "12345.6",
      block_timestamp: "2023-11-14T22:13:10Z",
      tx_hash: "0xabc",
    },
    { solUsd: 100, now }
  );
  assert.equal(buy.user, "WALLET1");
  assert.equal(buy.side, "buy");
  assert.equal(buy.sol, 5);
  assert.equal(buy.tokens, 12345.6);
  assert.equal(buy.src, "gecko");
  assert.equal(buy.at, Date.parse("2023-11-14T22:13:10Z"));

  const sell = normalizeGeckoTrade(
    { tx_from_address: "WALLET2", kind: "sell", volume_in_usd: 250, from_token_amount: "800", to_token_amount: "0", block_timestamp: "2023-11-14T22:13:10Z" },
    { solUsd: 100, now }
  );
  assert.equal(sell.side, "sell");
  assert.equal(sell.sol, 2.5);
  assert.equal(sell.tokens, 800);

  // без цены SOL объём в SOL неизвестен → 0 (киты не считаются выдуманно)
  assert.equal(normalizeGeckoTrade({ tx_from_address: "W", kind: "buy", volume_in_usd: 500 }, { solUsd: 0, now }).sol, 0);
  // нет кошелька → null
  assert.equal(normalizeGeckoTrade({ kind: "buy", volume_in_usd: 500 }, { solUsd: 100, now }), null);
  assert.equal(normalizeGeckoTrade(null), null);
});

test("pnlPct и computeTraderProfile: смарт-кошельки, доля топа, сделки на кошелёк", () => {
  assert.equal(pnlPct(40_000, 60_000), 50);
  assert.equal(pnlPct(40_000, 30_000), -25);
  assert.equal(pnlPct(0, 60_000), null);
  const now = 1_700_000_000_000;
  const created = now - 4 * 3_600_000;
  const trades = [
    { user: "EARLY", side: "buy", sol: 1, at: created + 60_000 },
    { user: "FLIP", side: "buy", sol: 1, at: created + 90_000 },
    { user: "FLIP", side: "sell", sol: 1, at: created + 300_000 }, // продал → не держит
    { user: "A", side: "buy", sol: 1, at: now - 60_000 },
    { user: "B", side: "buy", sol: 1, at: now - 30_000 },
    { user: "B", side: "buy", sol: 1, at: now - 20_000 },
  ];
  const p = computeTraderProfile(trades, { now, tokenCreatedAt: created, windowMin: 60, earlyMin: 5 });
  assert.equal(p.wallets, 2); // в окне 60 мин: A и B
  assert.equal(p.tradesPerWallet, 1.5); // 3 сделки / 2 кошелька
  assert.equal(p.topWalletSharePct, 66.7); // B: 2 SOL из 3
  assert.equal(p.earlyHolders, 1); // EARLY держит, FLIP продал
  assert.deepEqual(p.earlyWallets, ["EARLY"]);
  assert.equal(computeTraderProfile(null, { now }), null);
});

test("computeTraderProfile: выборка не покрывает первые минуты → «ранние» = первые 5 минут выборки", () => {
  const now = 1_700_000_000_000;
  const created = now - 4 * 3_600_000; // токену 4 часа
  const t0 = now - 20 * 60_000; // выборка начинается 20 минут назад
  const trades = [
    { user: "FIRST", side: "buy", sol: 1, at: t0 - 60_000 }, // самая ранняя сделка выборки, держит
    { user: "EARLY", side: "buy", sol: 0.5, at: t0 + 60_000 }, // в первых 5 мин выборки, держит
    { user: "FLIP", side: "buy", sol: 0.5, at: t0 + 120_000 },
    { user: "FLIP", side: "sell", sol: 0.5, at: t0 + 180_000 }, // продал → не держит
    { user: "OTHER", side: "buy", sol: 0.3, at: t0 + 10 * 60_000 }, // позже 5 мин → не «ранний»
  ];
  const p = computeTraderProfile(trades, { now, tokenCreatedAt: created, windowMin: 60, earlyMin: 5 });
  assert.equal(p.earlyHolders, 2);
  assert.ok(p.earlyWallets.includes("FIRST"));
  assert.ok(p.earlyWallets.includes("EARLY"));
  assert.ok(!p.earlyWallets.includes("FLIP"));
  assert.ok(!p.earlyWallets.includes("OTHER"));
});

test("narrative: одно слово у нескольких токенов → горячий нарратив", () => {
  const items = [
    { mint: "M1", symbol: "AICAT", name: "AI Cat" },
    { mint: "M2", symbol: "AIDOG", name: "AI Dog" },
    { mint: "M3", symbol: "AIFROG", name: "AI Frog" },
    { mint: "M4", symbol: "SOLPEPE", name: "Sol Pepe" },
  ];
  const hot = findHotNarrative(items, { minTokens: 3 });
  assert.equal(hot.keyword, "AI");
  assert.equal(hot.count, 3);
  assert.ok(hot.mints.includes("M2"));
  assert.equal(findHotNarrative(items, { minTokens: 5 }), null);
  assert.equal(hasKeyword({ symbol: "AIDOG", name: "AI Dog" }, "ai"), true);
  assert.equal(hasKeyword({ symbol: "SOLPEPE", name: "Sol Pepe" }, "AI"), false);
  assert.ok(tokensOf("$AI / SOL").has("AI"));
  assert.equal(tokensOf("SOL / SOLANA").size, 0);
});
