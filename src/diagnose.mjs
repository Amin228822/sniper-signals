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
import { fetchJson } from "./lib/http.mjs";
import { loadKol, loadDiscover } from "./datafiles.mjs";
import { computeWatchers, computeWhales, computeOrganic } from "./analysis/metrics.mjs";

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
    const detail = `${String(e?.message || e).slice(0, 160)}${e?.body ? " | " + String(e.body).slice(0, 120) : ""}`;
    row(false, name, `${Date.now() - t0}ms, ${detail}`);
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
  // если pump.fun молчит, берём пример токена из GeckoTerminal (только pump.fun-экосистема)
  const pools = (await Gecko.getNewPools()).filter((p) => !p.dex || Dex.isPumpDex(p.dex));
  sample = pools[0] ? { mint: pools[0].mint, symbol: pools[0].name, bondingCurve: pools[0].pool || null, dex: pools[0].dex, replies: null, vSol: 0 } : null;
  if (sample) console.log(`     пример из GeckoTerminal: ${sample.symbol} ${sample.mint} pool=${sample.bondingCurve} dex=${sample.dex}`);
}
if (sample) {
  console.log(`     пример: $${sample.symbol} ${sample.mint} reply_count=${sample.replies} vSol=${sample.vSol}`);
  if (coins) await probe("pump.fun детали монеты", () => Pump.getCoin(sample.mint), (c) => (c ? `created=${c.createdMs}, mc=$${Math.round(c.mcUsd)}` : "null"));
}

const solPairs = await probe("DexScreener getPairs(WSOL)", () => Dex.getPairs([WSOL_MINT]), (m) => `SOL=$${Dex.pairFacts(m.get(WSOL_MINT))?.priceUsd ?? "?"}`);
const solUsd = Dex.pairFacts(solPairs?.get?.(WSOL_MINT))?.priceUsd || 0;
await probe("DexScreener token-boosts", () => Dex.getTopBoosts(), (l) => `${l.length} шт.`);
await probe("GeckoTerminal new_pools", () => Gecko.getNewPools(), (l) => `${l.length} шт.`);
if (sample) {
  const GH = { accept: "application/json;version=20230302" };
  const GAPI = "https://api.geckoterminal.com/api/v2";
  await probe(
    "Gecko /tokens/{mint}/pools",
    () => fetchJson(`${GAPI}/networks/solana/tokens/${sample.mint}/pools?page=1`, { headers: GH }),
    (j) => `data=${(j?.data || []).length}`
  );
  const pool = sample.bondingCurve;
  if (pool) {
    await probe(
      "Gecko /pools/{pool}",
      () => fetchJson(`${GAPI}/networks/solana/pools/${pool}`, { headers: GH }),
      (j) => `dex=${j?.data?.relationships?.dex?.data?.id}, name=${j?.data?.attributes?.name}`
    );
    await probe(
      "Gecko /pools/{pool}/trades",
      () => fetchJson(`${GAPI}/networks/solana/pools/${pool}/trades`, { headers: GH }),
      (j) => `data=${(j?.data || []).length}${j?.data?.[0]?.attributes ? ", поля: " + Object.keys(j.data[0].attributes).join(",") : ""}`
    );
  }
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
  const tr = await probe(
    "Сделки (pump.fun → Gecko → RPC)",
    () => getTrades(sample.mint, { curve: sample.bondingCurve, pool: sample.bondingCurve, solUsd, pumpLimit: 50, rpcLimit: 15 }),
    (t) => `src=${t.src}, trades=${t.trades ? t.trades.length : 0}, diag=${JSON.stringify(t.diag || {})}`
  );
  if (tr?.trades?.length) {
    const w = computeWatchers(tr.trades, {});
    const wh = computeWhales(tr.trades, {});
    const org = computeOrganic(tr.trades, {});
    const first = tr.trades[0];
    console.log(`     сделки: пример user=${String(first.user).slice(0, 6)}… side=${first.side} sol=${first.sol} tokens=${first.tokens} cena=${new Date(first.at).toISOString()}`);
    console.log(`     метрики: 👁=${w.watchers} покупателей5м=${w.uniqueBuyers} buys=${w.buys} sells=${w.sells} китов60м=${wh.whales} organic=${org}%`);
  }
}

console.log("\n=== итог ===");
const failed = rows.filter((r) => r.startsWith("FAIL"));
console.log(failed.length ? `Проблемы:\n${failed.join("\n")}` : "Все источники отвечают.");
if (failed.some((r) => r.includes("Telegram"))) {
  console.log("Подсказка: проверь TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID; бот должен быть админом канала.");
}
