/**
 * RugCheck API (бесплатно, без ключа): https://api.rugcheck.xyz
 *   GET /v1/tokens/{mint}/report          — полный отчёт (холдеры, инсайдеры, рынки, риски)
 *   GET /v1/tokens/{mint}/report/summary  — короткая сводка
 *
 * Отчёт большой (~300 КБ), поэтому кэшируем по минту и берём только для
 * кандидатов, прошедших быстрый фильтр.
 */
import { clamp, fetchJson, num, round } from "../lib/http.mjs";

const BASE = "https://api.rugcheck.xyz";
const TTL_MS = 10 * 60_000;
const cache = new Map(); // mint -> { at, data }

export async function getReport(mint, { timeoutMs = 20_000 } = {}) {
  const hit = cache.get(mint);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;
  const data = await fetchJson(`${BASE}/v1/tokens/${mint}/report`, { timeoutMs, retries: 1 });
  cache.set(mint, { at: Date.now(), data });
  return data;
}

export async function getSummary(mint) {
  return fetchJson(`${BASE}/v1/tokens/${mint}/report/summary`, { timeoutMs: 15_000, retries: 1 });
}

const EXCLUDE_RX = /amm|lp\b|pool|burn|program|system|incinerator|bonding|vault|lock|treasury/i;

/**
 * Разбор отчёта RugCheck в плоские метрики.
 * Чистая функция (без сети) — покрыта тестом test/parsers.test.mjs.
 */
export function extractRug(report) {
  if (!report || typeof report !== "object") return null;
  const decimals = Number(report?.token?.decimals ?? 6);
  const supplyRaw = num(report?.token?.supply);
  const uiSupply = supplyRaw / 10 ** decimals;

  const known = report.knownAccounts && typeof report.knownAccounts === "object" ? report.knownAccounts : {};
  const knownType = (owner) => {
    const k = known[owner];
    if (!k) return "";
    return `${k.type || ""} ${k.name || ""} ${k.account || ""}`.trim();
  };

  const holders = Array.isArray(report.topHolders) ? report.topHolders : [];
  const rows = holders.slice(0, 25).map((h) => {
    const owner = String(h?.owner || h?.address || "");
    return {
      owner,
      pct: num(h?.pct),
      insider: Boolean(h?.insider),
      type: knownType(owner),
    };
  });
  for (const r of rows) r.excluded = EXCLUDE_RX.test(r.type);

  const adjusted = rows.filter((r) => !r.excluded).slice(0, 10);
  const top10AdjustedPct = round(adjusted.reduce((s, r) => s + r.pct, 0));
  const top10RawPct = round(holders.slice(0, 10).reduce((s, h) => s + num(h?.pct), 0));

  const insiderRows = rows.filter((r) => r.insider && !r.excluded);
  const bundlePct = round(insiderRows.reduce((s, r) => s + r.pct, 0));
  const graphInsiders = Number(report.graphInsidersDetected || 0);

  let creatorRaw = num(report.creatorBalance);
  let creatorPct = 0;
  if (creatorRaw > 0 && uiSupply > 0) {
    const creatorUi = creatorRaw > uiSupply ? creatorRaw / 10 ** decimals : creatorRaw;
    creatorPct = round(clamp((creatorUi / uiSupply) * 100, 0, 100));
  }

  const markets = Array.isArray(report.markets) ? report.markets : [];
  const lpLockedPct = markets.length ? Math.max(...markets.map((m) => num(m?.lp?.lpLockedPct) || 0)) : 0;
  const marketLiquidityUsd = markets.reduce((s, m) => s + num(m?.lp?.quoteUSD) + num(m?.lp?.baseUSD), 0);

  const risks = (Array.isArray(report.risks) ? report.risks : []).map((r) => ({
    name: String(r?.name || ""),
    level: String(r?.level || ""),
    value: String(r?.value || ""),
    description: String(r?.description || ""),
    score: num(r?.score),
  }));

  const totalHoldersRaw = report.totalHolders ?? report.total_holders ?? report.holders;
  const totalHolders = Number.isFinite(Number(totalHoldersRaw)) ? Number(totalHoldersRaw) : null;

  return {
    holders: totalHolders,
    top10AdjustedPct,
    top10RawPct,
    topHoldersSample: rows.length,
    bundleWallets: insiderRows.length,
    bundlePct,
    graphInsiders,
    creator: report.creator || null,
    creatorPct,
    lpLockedPct: round(lpLockedPct),
    marketLiquidityUsd,
    mintAuthority: report?.token?.mintAuthority ?? null,
    freezeAuthority: report?.token?.freezeAuthority ?? null,
    score: num(report.score_normalised),
    risks,
    symbol: report?.tokenMeta?.symbol || null,
    name: report?.tokenMeta?.name || null,
  };
}

/** Только «человеческие» риски RugCheck (warn/danger), для строки в сообщении. */
export function topRisks(rug, limit = 3) {
  if (!rug || !Array.isArray(rug.risks)) return [];
  return rug.risks
    .filter((r) => r.level === "danger" || r.level === "warn")
    .sort((a, b) => num(b.score) - num(a.score))
    .slice(0, limit);
}
