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
import { getMe, getChat, tgApi } from "./telegram.mjs";
import { loadEmojiMap } from "./lib/emoji.mjs";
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
  if (ENV.telegramChatId) {
    await probe("Telegram getChat", () => getChat(), (c) => `"${c.title || c.username || c.id}"`);
    // Проверка Premium-эмодзи (tg-emoji): Bot API разрешает custom emoji только ботам
    // с купленным username на Fragment — тест покажет точный ответ Telegram.
    await probe(
      "Telegram custom emoji (tg-emoji)",
      async () => {
        const map = loadEmojiMap("data/emoji.json", { fresh: true });
        const pairs = Object.entries(map).slice(0, 2);
        if (!pairs.length) throw new Error("data/emoji.json пуст — сначала mode=emoji");
        const tag = pairs.map(([e, id]) => `<tg-emoji emoji-id="${id}">${e}</tg-emoji>`).join(" ");
        const msg = await tgApi("sendMessage", {
          chat_id: ENV.telegramChatId,
          text: `Проверка Premium-эмодзи: ${tag}`,
          parse_mode: "HTML",
          disable_notification: true,
        });
        const types = (msg.entities || []).map((e) => e.type);
        const custom = types.filter((t) => t === "custom_emoji").length;
        await tgApi("deleteMessage", { chat_id: ENV.telegramChatId, message_id: msg.message_id }).catch(() => {});
        // Проверяем, что сами id валидные (иначе Telegram молча выбрасывает тег)
        let valid = "?";
        try {
          const st = await tgApi("getCustomEmojiStickers", { custom_emoji_ids: pairs.map(([, id]) => id) });
          valid = Array.isArray(st) ? `${st.length}/${pairs.length}` : "нет ответа";
        } catch (e) {
          valid = `ошибка: ${String(e.message).slice(0, 60)}`;
        }
        return `custom_emoji в entities: ${custom} (entities: ${types.join(",") || "нет"}), валидных id: ${valid}${
          custom === 0 ? " → Telegram выбрасывает tg-emoji (нужен купленный username на Fragment для бота)" : ""
        }`;
      },
      (v) => v
    );
  } else console.log("     TELEGRAM_CHAT_ID не задан (см. README_RU.md, шаг про канал)");
} else {
  console.log("     TELEGRAM_BOT_TOKEN не задан — пропускаю проверку Telegram");
}

await probe("Solana RPC getTokenSupply(WSOL)", () => Rpc.getTokenSupply(WSOL_MINT), (v) => (v ? `decimals=${v.decimals}` : "null"));

const coins = await probe("pump.fun список новых монет", () => Pump.listRecentCoins(5), (l) => `${l.length} шт.`);
if (!coins) {
  console.log("     проверяю зеркала pump.fun по отдельности:");
  for (const r of await Pump.probeHosts()) row(r.ok, `  ${r.host}`, r.detail);
  console.log("     пробую альтернативные пути pump.fun API:");
  const PH = { accept: "application/json", origin: "https://pump.fun", referer: "https://pump.fun/", "user-agent": "Mozilla/5.0" };
  const PROBE_MINT = "So11111111111111111111111111111111111111112";
  for (const u of [
    "https://frontend-api-v3.pump.fun/",
    "https://frontend-api-v3.pump.fun/coins",
    "https://frontend-api-v3.pump.fun/coins?limit=2",
    "https://frontend-api-v3.pump.fun/v2/coins?limit=2",
    "https://frontend-api-v3.pump.fun/coins/" + PROBE_MINT,
    "https://frontend-api-v3.pump.fun/trades/all/" + PROBE_MINT + "?limit=2",
    "https://swap-api.pump.fun/v1/coins?limit=2",
    "https://swap-api.pump.fun/coins?limit=2",
  ]) {
    try {
      const j = await fetchJson(u, { headers: PH, timeoutMs: 6000, retries: 0 });
      console.log("       OK  ", u.replace("https://", ""), "→", JSON.stringify(j).slice(0, 120));
    } catch (e) {
      console.log("       FAIL", u.replace("https://", ""), "→", String(e.message).slice(0, 100));
    }
  }
}
let sample = coins && coins[0];
if (!sample) {
  // если pump.fun молчит, берём пример токена из GeckoTerminal (только pump.fun-экосистема;
  // приоритет — bonding curve, по ней работает RPC-разбор сделок)
  const pools = (await Gecko.getNewPools()).filter((p) => !p.dex || Dex.isPumpDex(p.dex));
  const pick = pools.find((p) => String(p.dex).toLowerCase() === "pumpfun") || pools[0];
  sample = pick ? { mint: pick.mint, symbol: pick.name, bondingCurve: pick.pool || null, dex: pick.dex, replies: null, vSol: 0 } : null;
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
  console.log(`     пул: ${sample.bondingCurve} (dex=${sample.dex || "?"})`);
  // На frontend-api-v3.pump.fun путь /trades/all/{mint} существует (вернул 400 на неверный минт) — проверяем на реальном
  const PH2 = { accept: "application/json", origin: "https://pump.fun", referer: "https://pump.fun/", "user-agent": "Mozilla/5.0" };
  await probe(
    "pump.fun /trades/all/{mint} (реальный минт)",
    () => fetchJson(`https://frontend-api-v3.pump.fun/trades/all/${sample.mint}?limit=5&offset=0&minimumSize=0`, { headers: PH2, timeoutMs: 8000 }),
    (j) => {
      const list = Array.isArray(j) ? j : Array.isArray(j?.trades) ? j.trades : null;
      return `items=${list ? list.length : "?"}${list?.[0] ? ", поля: " + Object.keys(list[0]).join(",") : ""}`;
    }
  );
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
    // распределение для настройки «органического объёма»
    const byUser = new Map();
    for (const t of tr.trades) {
      const a = byUser.get(t.user) || [];
      a.push(t);
      byUser.set(t.user, a);
    }
    const totalSol = tr.trades.reduce((s, t) => s + (Number(t.sol) || 0), 0);
    const share = (minTrades) => {
      let bad = 0;
      for (const a of byUser.values()) if (a.length > minTrades) for (const t of a) bad += Number(t.sol) || 0;
      return totalSol > 0 ? (((totalSol - bad) / totalSol) * 100).toFixed(1) + "%" : "n/a";
    };
    const rt = (sec) => {
      let bad = 0;
      for (const a of byUser.values()) {
        const s = a.slice().sort((x, y) => x.at - y.at);
        for (let i = 1; i < s.length; i++) {
          if (s[i].side !== s[i - 1].side && s[i].at - s[i - 1].at <= sec * 1000) {
            for (const t of a) bad += Number(t.sol) || 0;
            break;
          }
        }
      }
      return totalSol > 0 ? (((totalSol - bad) / totalSol) * 100).toFixed(1) + "%" : "n/a";
    };
    const counts = [...byUser.values()].map((a) => a.length).sort((a, b) => b - a);
    console.log(
      `     organic-распределение: кошельков=${byUser.size}, всего SOL=${totalSol.toFixed(1)}, топ-счётчики=${counts.slice(0, 8).join(",")}; органика без >4 сделок=${share(4)}, без >8=${share(8)}, без >15=${share(15)}, без >25=${share(25)}; без round-trip 120с=${rt(120)}, 30с=${rt(30)}, 10с=${rt(10)}`
    );
  }
}

console.log("\n=== итог ===");
const failed = rows.filter((r) => r.startsWith("FAIL"));
console.log(failed.length ? `Проблемы:\n${failed.join("\n")}` : "Все источники отвечают.");
if (failed.some((r) => r.includes("Telegram"))) {
  console.log("Подсказка: проверь TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID; бот должен быть админом канала.");
}
