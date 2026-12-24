/**
 * Публичный (неофициальный) frontend-API pump.fun. Ключ не нужен.
 * Cloudflare иногда закрывает хост для серверных IP, поэтому пробуем зеркала
 * и запоминаем рабочее (тот же приём, что в VortexSniper).
 */
import { fetchJson, num } from "../lib/http.mjs";
import { UA } from "../lib/http.mjs";

export const HOSTS = [
  "https://frontend-api-v3.pump.fun",
  "https://frontend-api-v2.pump.fun",
  "https://frontend-api.pump.fun",
  "https://client-api.pump.fun",
  "https://advanced-api.pump.fun",
];
let workingHost = null;

const HEADERS = {
  accept: "application/json, text/plain, */*",
  "accept-language": "en-US,en;q=0.9",
  origin: "https://pump.fun",
  referer: "https://pump.fun/",
  "user-agent": UA,
};

export async function pumpJson(pathname, { timeoutMs = 7000 } = {}) {
  const hosts = workingHost ? [workingHost, ...HOSTS.filter((h) => h !== workingHost)] : HOSTS;
  const errors = [];
  for (const host of hosts) {
    try {
      const j = await fetchJson(host + pathname, { headers: HEADERS, timeoutMs, retries: 0 });
      workingHost = host;
      return j;
    } catch (e) {
      errors.push(`${host.replace("https://", "")}: ${String(e.message).slice(0, 80)}`);
    }
  }
  throw new Error(`pump.fun недоступен (${errors.join(" | ")})`);
}

/** Проверка всех зеркал по отдельности (для diagnose). Возвращает список строк OK/FAIL. */
export async function probeHosts() {
  const out = [];
  for (const host of HOSTS) {
    try {
      const j = await fetchJson(`${host}/coins?limit=1&sort=created_timestamp&order=DESC&includeNsfw=false`, { headers: HEADERS, timeoutMs: 6000, retries: 0 });
      const n = Array.isArray(j) ? j.length : Array.isArray(j?.coins) ? j.coins.length : 0;
      out.push({ host, ok: true, detail: `coins=${n}` });
    } catch (e) {
      out.push({ host, ok: false, detail: String(e.message).slice(0, 120) });
    }
  }
  return out;
}

/** Секунды/миллисекунды → миллисекунды (pump.fun отдаёт секунды). */
export function toMs(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1e12 ? n * 1000 : n;
}

/** Привести объект монеты pump.fun к внутреннему виду. */
export function normalizeCoin(c) {
  if (!c || typeof c !== "object") return null;
  const mint = String(c.mint || c.address || "").trim();
  if (!mint) return null;
  const vSolLamports = num(c.virtual_sol_reserves);
  const vTokensRaw = num(c.virtual_token_reserves);
  const decimals = Number(c.decimals ?? 6);
  const supplyRaw = num(c.total_supply);
  const supply = supplyRaw ? supplyRaw / 10 ** decimals : 0;
  let priceUsd = num(c.usd_market_cap) && supply ? num(c.usd_market_cap) / supply : 0;
  return {
    mint,
    symbol: String(c.symbol || "").trim(),
    name: String(c.name || "").trim(),
    creator: String(c.creator || "").trim() || null,
    bondingCurve: String(c.bonding_curve || "").trim() || null,
    complete: Boolean(c.complete),
    createdMs: toMs(c.created_timestamp),
    lastTradeMs: toMs(c.last_trade_timestamp),
    mcUsd: num(c.usd_market_cap) || num(c.market_cap) || 0,
    vSol: vSolLamports / 1e9, // виртуальный SOL-резерв кривой
    vTokens: vTokensRaw / 10 ** decimals,
    supply,
    priceUsd,
    replies: Number.isFinite(Number(c.reply_count)) ? Number(c.reply_count) : Array.isArray(c.replies) ? c.replies.length : null,
    twitter: String(c.twitter || "").trim() || null,
    telegram: String(c.telegram || "").trim() || null,
    website: String(c.website || "").trim() || null,
    image: c.image_uri || null,
    raydiumPool: c.raydium_pool || null,
    nsfw: Boolean(c.nsfw),
  };
}

/** Последние созданные монеты. */
export async function listRecentCoins(limit = 50) {
  const j = await pumpJson(`/coins?limit=${limit}&sort=created_timestamp&order=DESC&includeNsfw=false`);
  const list = Array.isArray(j) ? j : Array.isArray(j?.coins) ? j.coins : [];
  return list.map(normalizeCoin).filter(Boolean);
}

/** Монеты с самой большой капой (для добора кандидатов, если свежие не прошли фильтры). */
export async function listTopCoins(limit = 50) {
  const j = await pumpJson(`/coins?limit=${limit}&sort=market_cap&order=DESC&includeNsfw=false`);
  const list = Array.isArray(j) ? j : Array.isArray(j?.coins) ? j.coins : [];
  return list.map(normalizeCoin).filter(Boolean);
}

/** Детали одной монеты (может не быть — тогда null). */
export async function getCoin(mint) {
  try {
    const j = await pumpJson(`/coins/${mint}`);
    return normalizeCoin(j);
  } catch {
    return null;
  }
}

/**
 * Последние сделки по монете (если эндпоинт доступен). Возвращает сырой массив или null.
 * Формат элемента не документирован — нормализация в normalizePumpTrade().
 */
export async function getRawTrades(mint, limit = 200) {
  try {
    const j = await pumpJson(`/trades/all/${mint}?limit=${limit}&offset=0&minimumSize=0`);
    const list = Array.isArray(j) ? j : Array.isArray(j?.trades) ? j.trades : null;
    return list;
  } catch {
    return null;
  }
}

/** Нормализация сделки из frontend-API (терпимо к разным именам полей). */
export function normalizePumpTrade(t, { now = Date.now() } = {}) {
  if (!t || typeof t !== "object") return null;
  const user = String(t.user || t.userAddress || t.trader || t.wallet || t.owner || "").trim();
  if (!user) return null;
  const rawSide = String(t.tx_type ?? t.txType ?? t.type ?? t.side ?? t.is_buy ?? "").toLowerCase();
  const side = rawSide.includes("sell") || rawSide === "false" ? "sell" : "buy";
  let sol = num(t.sol_amount ?? t.solAmount ?? t.sol ?? t.sol_amount_ui ?? 0);
  // pump.fun обычно отдаёт лампорты: 0.5 SOL = 500000000
  if (sol > 100_000) sol = sol / 1e9;
  let tokens = num(t.token_amount ?? t.tokenAmount ?? t.amount ?? 0);
  if (tokens > 1e9) tokens = tokens / 1e6;
  const atRaw = t.timestamp ?? t.time ?? t.blockTime ?? t.created_at ?? t.block_time ?? 0;
  const at = atRaw ? toMs(atRaw) : now;
  return { user, side, sol, tokens, at, sig: t.signature || t.tx_hash || null, src: "pump" };
}
