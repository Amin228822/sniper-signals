#!/usr/bin/env node
/**
 * Диагностика: какие бесплатные источники реально отвечают с этого хоста и
 * какие поля они отдают. Запускай первым делом после настройки секретов:
 *   node src/diagnose.mjs        (или Actions -> Run workflow -> mode=diagnose)
 */
import { ENV, WSOL_MINT } from "./config.mjs";
import * as Pump from "./providers/pumpfun.mjs";
import * as Dex from "./providers/dexscreener.mjs";
import * as Gecko from "./providers/geckoterminal.mjs";
import * as Rug from "./providers/rugcheck.mjs";
import * as Rpc from "./providers/rpc.mjs";
import { getTrades } from "./providers/trades.mjs";
import { getMe, getChat } from "./telegram.mjs";
import { loadKol, loadDiscover } from "./datafiles.mjs";

const rows = [];
function row(ok, name, detail = "") {
  const s = `${ok ? "OK  " : "FAIL"} ${name}${detail ? " — " + detail : ""}`;
  rows.push(s);
  console.log(s);
}
async function probe(name, fn, describe = (v) => "") {
  const t0 = Date.now();
  try {
    const v = await fn();
    row(true, name, `${Date.now() - t0}ms${describe(v) ? ", " + describe(v) : ""}`);
    return v;
  } catch (e) {
    row(false, name, `${Date.now() - t0}ms, ${String(e?.message || e).slice(0, 120)}`);
    return null;
  }
}

console.log("=== sniper-signals diagnose ===");
console.log("RPC:", ENV.rpcUrl.replace(/api-key=[^&]+/, "api-key=***"));
console.log("Helius key:", ENV.heliusKey ? "есть" : "нет (публичный RPC — медленнее и с лимитами)");
console.log("Gemini key:", ENV.geminiKey ? "есть" : "нет (ИИ-фраза выключена, вердикт — шаблоном)");
console.log("KOL в data/kol.json:", loadKol().size, "| Discover в data/discover.json:", loadDiscover().size);

if (ENV.telegramToken) {
  await probe("Telegram getMe", () => getMe(), (m) => `@${m.username}`);
  if (ENV.telegramChatId) await probe("Telegram getChat", () => getChat(), (c) => `"${c.title || c.username || c.id}"`);
  else console.log("     TELEGRAM_CHAT_ID не задан (см. README_RU.md, шаг про канал)");
} else {
  console.log("     TELEGRAM_BOT_TOKEN не задан — пропускаю проверку Telegram");
}

await probe("Solana RPC getTokenSupply(WSOL)", () => Rpc.getTokenSupply(WSOL_MINT), (v) => (v ? `decimals=${v.decimals}` : "null"));

const coins = await probe("pump.fun список новых монет", () => Pump.listRecentCoins(5), (l) => `${l.length} шт.`);
if (!coins) {
  console.log("     проверяю зеркала pump.fun по отдельности:");
  for (const r of await Pump.probeHosts()) row(r.ok, `  ${r.host}`, r.detail);
}
let sample = coins && coins[0];
if (!sample) {
  // если pump.fun молчит, берём пример токена из GeckoTerminal (он работает без ключа)
  const pools = await Gecko.getNewPools();
  sample = pools[0] ? { mint: pools[0].mint, symbol: pools[0].name, bondingCurve: pools[0].pool || null, replies: null, vSol: 0 } : null;
  if (sample) console.log(`     пример из GeckoTerminal: ${sample.symbol} ${sample.mint} pool=${sample.bondingCurve}`);
}
if (sample) {
  console.log(`     пример: $${sample.symbol} ${sample.mint} reply_count=${sample.replies} vSol=${sample.vSol}`);
  if (coins) await probe("pump.fun детали монеты", () => Pump.getCoin(sample.mint), (c) => (c ? `created=${c.createdMs}, mc=$${Math.round(c.mcUsd)}` : "null"));
}

await probe("DexScreener getPairs(WSOL)", () => Dex.getPairs([WSOL_MINT]), (m) => `SOL=$${Dex.pairFacts(m.get(WSOL_MINT))?.priceUsd ?? "?"}`);
await probe("DexScreener token-boosts", () => Dex.getTopBoosts(), (l) => `${l.length} шт.`);
await probe("GeckoTerminal new_pools", () => Gecko.getNewPools(), (l) => `${l.length} шт.`);
if (sample) {
  const solPair = await Dex.getPairs([WSOL_MINT]).catch(() => new Map());
  const solUsd = Dex.pairFacts(solPair.get(WSOL_MINT))?.priceUsd || 0;
  await probe("GeckoTerminal пулы токена", () => Gecko.getTokenPools(sample.mint), (l) => `${l.length} шт.`);
  await probe("GeckoTerminal сделки пула", async () => {
    const pools = await Gecko.getTokenPools(sample.mint);
    const pool = pools[0]?.pool || sample.bondingCurve;
    const attrs = await Gecko.getPoolTrades(pool);
    return { attrs, pool };
  }, (v) => `${v.attrs.length} шт. (pool=${String(v.pool).slice(0, 8)}…), первая: ${v.attrs[0] ? Object.keys(v.attrs[0]).slice(0, 6).join(",") + " kind=" + v.attrs[0].kind : "нет"}, solUsd=${solUsd}`);
}

if (sample) {
  const report = await probe("RugCheck report", () => Rug.getReport(sample.mint), (r) => {
    if (!r) return "null";
    const keys = Object.keys(r);
    return `поля: ${["totalHolders", "topHolders", "knownAccounts", "graphInsidersDetected", "markets", "risks"].filter((k) => k in r).join(",")}`;
  });
  if (report) {
    const rug = Rug.extractRug(report);
    console.log(`     holders=${rug.holders} top10adj=${rug.top10AdjustedPct}% bundle=${rug.bundlePct}% creator=${rug.creatorPct}% lp=${rug.lpLockedPct}%`);
  }
  if (sample.bondingCurve) {
    await probe("Сделки (pump.fun → RPC)", () => getTrades(sample.mint, { curve: sample.bondingCurve, pumpLimit: 50, rpcLimit: 15 }), (t) => `src=${t.src}, trades=${t.trades ? t.trades.length : 0}`);
  }
}

console.log("\n=== итог ===");
const failed = rows.filter((r) => r.startsWith("FAIL"));
console.log(failed.length ? `Проблемы:\n${failed.join("\n")}` : "Все источники отвечают.");
if (failed.some((r) => r.includes("Telegram"))) {
  console.log("Подсказка: проверь TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID; бот должен быть админом канала.");
}
