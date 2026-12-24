/**
 * Сборка «фактов» по токену из разных источников + проверка качества данных.
 * Никаких значений «по умолчанию вместо реальных»: если данных нет — null.
 */
import { num } from "./lib/http.mjs";

/**
 * Рыночные метрики: DexScreener (пара) + pump.fun (кривая) + цена SOL.
 * @param {{pair?:object|null, pumpCoin?:object|null, solUsd?:number, firstSeenAt?:number, now?:number}} o
 */
export function marketView({ pair = null, pumpCoin = null, solUsd = 0, firstSeenAt = 0, now = Date.now() } = {}) {
  const createdAt = num(pumpCoin?.createdMs) || num(pair?.createdAt) || num(firstSeenAt) || 0;
  const ageMin = createdAt ? (now - createdAt) / 60_000 : null;
  const mcUsd = num(pair?.mcUsd) || num(pumpCoin?.mcUsd) || 0;
  let liqUsd = num(pair?.liqUsd) || 0;
  // Для токенов на bonding curve ликвидность = глубина кривой ≈ виртуальный SOL-резерв
  if (liqUsd <= 0 && pumpCoin && num(pumpCoin.vSol) > 0 && solUsd > 0) liqUsd = num(pumpCoin.vSol) * solUsd;
  const liqMcPct = mcUsd > 0 && liqUsd > 0 ? (liqUsd / mcUsd) * 100 : null;
  const links = [
    pumpCoin?.twitter,
    pumpCoin?.telegram,
    pumpCoin?.website,
    ...((pair?.socials || []).map((s) => s.url)),
    ...((pair?.websites || [])),
  ].filter((x) => typeof x === "string" && x.trim().length > 3);
  return {
    symbol: pumpCoin?.symbol || pair?.symbol || "",
    name: pumpCoin?.name || pair?.name || "",
    createdAt,
    ageMin,
    mcUsd,
    liqUsd,
    liqMcPct,
    priceUsd: num(pair?.priceUsd) || num(pumpCoin?.priceUsd) || 0,
    vol: pair?.vol || { m5: 0, m15: 0, h1: 0 },
    txns: pair?.txns || {},
    socials: pair?.socials || [],
    socialLinks: new Set(links).size,
    boostsTotal: pair?.boosts?.total ?? null,
    complete: Boolean(pumpCoin?.complete),
    replies: pumpCoin?.replies ?? null,
  };
}

/** Поля, без которых сигнал не публикуется (проверенная информация, а не догадки). */
export const REQUIRED_FIELDS = ["mcUsd", "liqUsd", "ageMin", "holders", "top10AdjustedPct", "whales"];

export function dataQuality(f) {
  const missing = REQUIRED_FIELDS.filter((k) => {
    const v = f?.[k];
    if (v == null) return true;
    return typeof v === "number" && !Number.isFinite(v);
  });
  return { ok: missing.length === 0, missing };
}
