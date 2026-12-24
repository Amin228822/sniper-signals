/**
 * DexScreener API — бесплатно, без ключа.
 * Документация: https://docs.dexscreener.com/api/reference
 *   GET /tokens/v1/solana/{mint1,mint2,...}  (до 30 адресов, батч)
 *   GET /latest/dex/tokens/{mint1,mint2,...} (старый формат, запасной)
 *   GET /token-boosts/top/v1 , /token-profiles/latest/v1
 */
import { chunk, fetchJson, num } from "../lib/http.mjs";

const BASE = "https://api.dexscreener.com";

/** DEX-идентификаторы pump.fun: bonding curve (до выпуска) и PumpSwap (после). */
export const PUMP_DEX_IDS = new Set(["pumpfun", "pumpswap"]);
export const isPumpDex = (dexId) => PUMP_DEX_IDS.has(String(dexId || "").toLowerCase());

/**
 * Токен уже мигрировал (выпущен с bonding curve)?
 * Признаки: DexScreener отдаёт пару на `pumpswap` (пул создаётся при миграции),
 * либо pump.fun пометил монету `complete: true`. `pumpfun` = ещё на кривой.
 */
export function isMigrated({ dexId = "", complete = false } = {}) {
  if (complete === true) return true;
  const d = String(dexId || "").toLowerCase();
  return Boolean(d) && d !== "pumpfun";
}

function asArray(j) {
  if (Array.isArray(j)) return j;
  if (j && Array.isArray(j.pairs)) return j.pairs;
  return [];
}

/** Батч данных по минтам. Возвращает Map(mint → лучшая пара по ликвидности). */
export async function getPairs(mints) {
  const out = new Map();
  const unique = [...new Set((mints || []).filter((m) => typeof m === "string" && m.length >= 32))];
  for (const part of chunk(unique, 30)) {
    let list = [];
    try {
      list = asArray(await fetchJson(`${BASE}/tokens/v1/solana/${part.join(",")}`, { retries: 1 }));
    } catch {
      try {
        list = asArray(await fetchJson(`${BASE}/latest/dex/tokens/${part.join(",")}`, { retries: 1 }));
      } catch {
        continue;
      }
    }
    for (const p of list) {
      const mint = p?.baseToken?.address;
      if (!mint) continue;
      const liq = num(p?.liquidity?.usd);
      const prev = out.get(mint);
      if (!prev || liq > num(prev?.liquidity?.usd)) out.set(mint, p);
    }
  }
  return out;
}

/** Пары, которые прямо сейчас продвигают (boosts) — бесплатный сигнал «шума». */
export async function getTopBoosts() {
  try {
    const j = await fetchJson(`${BASE}/token-boosts/top/v1`, { retries: 1 });
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}

export async function getLatestProfiles() {
  try {
    const j = await fetchJson(`${BASE}/token-profiles/latest/v1`, { retries: 1 });
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}

/** Достать из пары нужные метрики (или null). */
export function pairFacts(pair) {
  if (!pair || typeof pair !== "object") return null;
  const created = Number(pair.pairCreatedAt);
  return {
    priceUsd: num(pair.priceUsd),
    mcUsd: num(pair.marketCap) || num(pair.fdv),
    fdvUsd: num(pair.fdv),
    liqUsd: num(pair?.liquidity?.usd),
    vol: {
      m5: num(pair?.volume?.m5),
      m15: num(pair?.volume?.m15),
      h1: num(pair?.volume?.h1),
      h6: num(pair?.volume?.h6),
      h24: num(pair?.volume?.h24),
    },
    txns: {
      buys5: num(pair?.txns?.m5?.buys),
      sells5: num(pair?.txns?.m5?.sells),
      buys15: num(pair?.txns?.m15?.buys),
      sells15: num(pair?.txns?.m15?.sells),
      buys1h: num(pair?.txns?.h1?.buys),
      sells1h: num(pair?.txns?.h1?.sells),
    },
    createdAt: Number.isFinite(created) && created > 0 ? created : 0,
    socials: Array.isArray(pair?.info?.socials)
      ? pair.info.socials.map((s) => ({ type: s.type || s.platform || "", url: s.url || "" }))
      : [],
    websites: Array.isArray(pair?.info?.websites) ? pair.info.websites.map((w) => w.url || "") : [],
    boosts: pair.boosts && typeof pair.boosts === "object" ? { active: num(pair.boosts.active), total: num(pair.boosts.total) } : null,
    priceChange: { m5: num(pair?.priceChange?.m5), m15: num(pair?.priceChange?.m15), h1: num(pair?.priceChange?.h1) },
    dexId: pair.dexId || "",
    pairAddress: pair.pairAddress || "",
    name: pair?.baseToken?.name || "",
    symbol: pair?.baseToken?.symbol || "",
  };
}
