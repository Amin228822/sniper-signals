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
    createdAt: Number.isFinite(created) ? created : 0,
    mcUsd: num(attr.market_cap_usd) || num(attr.fdv_usd),
    liqUsd: num(attr.reserve_in_usd),
    vol5: num(attr?.volume_usd?.m5),
    buys5: num(attr?.transactions?.m5?.buys),
    sells5: num(attr?.transactions?.m5?.sells),
  };
}

export async function getNewPools() {
  try {
    const j = await fetchJson(`${BASE}/networks/solana/new_pools?page=1`, { headers: HEADERS, retries: 1 });
    return (j?.data || []).map(mapPool).filter(Boolean);
  } catch {
    return [];
  }
}

export async function getTrendingPools(duration = "5m") {
  try {
    const j = await fetchJson(`${BASE}/networks/solana/trending_pools?page=1&duration=${encodeURIComponent(duration)}`, { headers: HEADERS, retries: 1 });
    return (j?.data || []).map(mapPool).filter(Boolean);
  } catch {
    return [];
  }
}
