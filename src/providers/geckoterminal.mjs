/**
 * GeckoTerminal API (бесплатно, без ключа) — новые и трендовые пулы Solana.
 * Нужен только как дополнительный фид кандидатов.
 */
import { fetchJson, num } from "../lib/http.mjs";

const BASE = "https://api.geckoterminal.com/api/v2";
const HEADERS = { accept: "application/json;version=20230302" };

function mapPool(d) {
  const attr = d?.attributes || {};
  const mint = String(d?.relationships?.base_token?.data?.id || "").replace(/^solana_/, "");
  if (!mint) return null;
  const created = Date.parse(attr.pool_created_at || "");
  return {
    mint,
    pool: attr.address || null,
    name: attr.name || "",
    symbol: String(attr.name || "").split("/")[0].trim(), // «TICKER / SOL» → TICKER
    dex: d?.relationships?.dex?.data?.id || "",
    createdAt: Number.isFinite(created) ? created : 0,
    mcUsd: num(attr.market_cap_usd) || num(attr.fdv_usd),
    liqUsd: num(attr.reserve_in_usd),
    vol5: num(attr?.volume_usd?.m5),
    buys5: num(attr?.transactions?.m5?.buys),
    sells5: num(attr?.transactions?.m5?.sells),
  };
}

/** Новые пулы Solana. Одна страница = 20 пулов; pages=2 → 40 кандидатов за цикл (лимит Gecko 30 запр/мин). */
export async function getNewPools({ pages = 2 } = {}) {
  const out = [];
  const seen = new Set();
  for (let p = 1; p <= pages; p++) {
    try {
      const j = await fetchJson(`${BASE}/networks/solana/new_pools?page=${p}`, { headers: HEADERS, retries: 1 });
      const list = (j?.data || []).map(mapPool).filter(Boolean);
      if (!list.length) break;
      for (const x of list) {
        if (seen.has(x.mint)) continue;
        seen.add(x.mint);
        out.push(x);
      }
    } catch {
      break;
    }
  }
  return out;
}

export async function getTrendingPools(duration = "5m") {
  const out = [];
  const seen = new Set();
  for (const page of [1]) {
    try {
      const j = await fetchJson(`${BASE}/networks/solana/trending_pools?page=${page}&duration=${encodeURIComponent(duration)}`, { headers: HEADERS, retries: 1 });
      const list = (j?.data || []).map(mapPool).filter(Boolean);
      if (!list.length) break;
      for (const x of list) {
        if (seen.has(x.mint)) continue;
        seen.add(x.mint);
        out.push(x);
      }
    } catch {
      break;
    }
  }
  return out;
}

/** Пулы токена (по минту) — нужны, чтобы взять сделки из GeckoTerminal. */
export async function getTokenPools(mint) {
  try {
    const j = await fetchJson(`${BASE}/networks/solana/tokens/${mint}/pools?page=1`, { headers: HEADERS, retries: 1, timeoutMs: 12_000 });
    return (j?.data || []).map((d) => ({
      pool: d?.attributes?.address || String(d?.id || "").split("_").pop() || null,
      dex: d?.relationships?.dex?.data?.id || "",
      reserveUsd: num(d?.attributes?.reserve_in_usd),
      createdAt: Date.parse(d?.attributes?.pool_created_at || "") || 0,
    })).filter((p) => p.pool);
  } catch {
    return [];
  }
}

/**
 * Последние сделки пула (бесплатно, без ключа). GeckoTerminal отдаёт до ~300 последних сделок.
 * Формат: { attributes: { tx_hash, kind: "buy"|"sell", volume_in_usd, from_token_amount,
 *   to_token_amount, block_timestamp, tx_from_address } }.
 */
export async function getPoolTrades(pool, { minVolumeUsd = 0 } = {}) {
  try {
    const j = await fetchJson(
      `${BASE}/networks/solana/pools/${pool}/trades?trade_volume_in_usd_greater_than=${encodeURIComponent(minVolumeUsd)}`,
      { headers: HEADERS, retries: 1, timeoutMs: 15_000 }
    );
    return Array.isArray(j?.data) ? j.data.map((d) => d?.attributes || null).filter(Boolean) : [];
  } catch {
    return [];
  }
}
