/**
 * Объяснимый ИИ-скор риска (0..100, чем больше — тем опаснее).
 *
 * Это детерминированная модель (веса ниже), а не «чёрный ящик»: в сообщении
 * показываются конкретные факторы и сколько баллов каждый добавил. Любой
 * фактор, для которого нет данных, помечается как «n/a» и получает средний
 * штраф — мы не делаем вид, что знаем.
 *
 * Максимумы: liq/MC 22, top-10 20, bundle 18, creator 12, organic 14,
 * возраст 10, ликвидность $ 11, холдеры 8, authorities 12, Sync 8  = 135.
 */
import { clamp, round } from "../lib/http.mjs";

const MAX = { liqMc: 22, top10: 20, bundle: 18, creator: 12, organic: 14, age: 10, liqUsd: 11, holders: 8, auth: 12, sync: 8 };
export const RISK_MAX = Object.values(MAX).reduce((a, b) => a + b, 0);

function tier(value, tiers, unknownPoints) {
  if (value == null || !Number.isFinite(Number(value))) return { points: unknownPoints, known: false };
  const v = Number(value);
  for (const [limit, points] of tiers) if (v < limit) return { points, known: true };
  return { points: tiers[tiers.length - 1][1], known: true };
}

/**
 * @param {object} f факты по токену (см. src/facts.mjs)
 */
export function riskScore(f = {}) {
  const reasons = [];
  const add = (label, detail, points, known = true) => {
    reasons.push({ label, detail, points, known });
    return { points, known };
  };

  // 1) Ликвидность / капитализация
  const liqMc = f.liqMcPct;
  const liqMcR = tier(liqMc, [[3, 22], [5, 17], [8, 10], [15, 5], [Infinity, 1]], 12);
  add("низкая ликвидность", liqMc == null ? "Liq/MC n/a" : `Liq/MC ${round(liqMc, 1)}%`, liqMcR.points, liqMcR.known);

  // 2) Топ-10 (Adjusted)
  const top10 = f.top10AdjustedPct;
  const top10R = tier(top10, [[15, 2], [25, 7], [35, 14], [Infinity, 20]], 12);
  add("концентрация топ-10", top10 == null ? "n/a" : `Топ-10 ${round(top10, 1)}%`, top10R.points, top10R.known);

  // 3) Bundle / Cluster
  const bundlePct = f.bundlePct;
  const bundleR = tier(bundlePct, [[2, 2], [5, 6], [10, 12], [Infinity, 18]], 8);
  add("bundle/cluster", bundlePct == null ? "n/a" : `${round(bundlePct, 1)}% supply`, bundleR.points, bundleR.known);

  // 4) Кошелёк создателя
  const creatorPct = f.creatorPct;
  const creatorR = tier(creatorPct, [[1, 1], [5, 6], [Infinity, 12]], 6);
  add("доля создателя", creatorPct == null ? "n/a" : `${round(creatorPct, 1)}% supply`, creatorR.points, creatorR.known);

  // 5) Organic volume
  const organic = f.organicPct;
  let organicPts;
  const organicKnown = organic != null;
  if (organic == null) organicPts = 8;
  else if (organic < 40) organicPts = 14;
  else if (organic < 60) organicPts = 9;
  else if (organic < 80) organicPts = 4;
  else organicPts = 1;
  add("organic volume", organic == null ? "n/a" : `${round(organic, 0)}%`, organicPts, organicKnown);

  // 6) Возраст
  const ageMin = f.ageMin;
  const ageR = tier(ageMin, [[30, 10], [90, 5], [240, 3], [Infinity, 1]], 5);
  add("молодой токен", ageMin == null ? "n/a" : fmtAgeShort(ageMin), ageR.points, ageR.known);

  // 7) Абсолютная ликвидность
  const liqUsd = f.liqUsd;
  const liqR = tier(liqUsd, [[8000, 11], [15000, 7], [30000, 3], [Infinity, 1]], 7);
  add("тонкая ликвидность", liqUsd == null ? "n/a" : `$${Math.round(liqUsd / 1000)}k`, liqR.points, liqR.known);

  // 8) Холдеры
  const holders = f.holders;
  const holdersR = tier(holders, [[150, 8], [300, 4], [Infinity, 1]], 5);
  add("мало холдеров", holders == null ? "n/a" : `${Math.round(holders)}`, holdersR.points, holdersR.known);

  // 9) Активные authorities (минт/заморозка) — мгновенный «стоп»
  const authActive = Boolean(f.mintAuthority) || Boolean(f.freezeAuthority);
  const authPts = authActive ? 12 : 0;
  if (authActive) add("активны mint/freeze authority", "создатель может печатать/заморозить", authPts, true);

  // 10) Social-Onchain Sync
  const sync = f.sync;
  const syncLow = sync === "LOW";
  const syncPts = syncLow ? 8 : sync === "MEDIUM" ? 4 : sync === "HIGH" ? 0 : 3;
  add("social/on-chain sync", sync ? String(sync) : "n/a", syncPts, Boolean(sync));

  const sum = reasons.reduce((s, r) => s + r.points, 0);
  const score = clamp(Math.round((sum / RISK_MAX) * 100), 0, 100);

  const level = score <= 35 ? "low" : score <= 60 ? "medium" : "high";
  const levelRu = level === "low" ? "низкий" : level === "medium" ? "средний" : "высокий";

  // Риск рагпула: только «раг-факторы»
  const rugMax = MAX.liqMc + MAX.top10 + MAX.bundle + MAX.creator + MAX.auth + 16;
  const lpLocked = f.lpLockedPct;
  const lpPts = lpLocked == null ? 8 : lpLocked < 50 ? 16 : lpLocked < 80 ? 8 : 0;
  const rugPct = clamp(Math.round(((liqMcR.points + top10R.points + bundleR.points + creatorR.points + authPts + lpPts) / rugMax) * 100), 0, 100);
  const rugLevel = rugPct < 30 ? "низкий" : rugPct < 60 ? "средний" : "высокий";

  const hardBlock = authActive || syncLow;
  let verdict;
  let verdictCode;
  if (hardBlock) {
    verdict = authActive ? "не покупать — активны mint/freeze authority" : "не покупать — Social/On-chain LOW (шум без денег)";
    verdictCode = "avoid";
  } else if (score <= 35) {
    verdict = "покупать — да";
    verdictCode = "buy";
  } else if (score <= 55) {
    verdict = "покупать — рискованно, только малый размер";
    verdictCode = "risky";
  } else {
    verdict = "не покупать";
    verdictCode = "avoid";
  }

  const top = reasons
    .filter((r) => r.points > 0)
    .sort((a, b) => b.points - a.points)
    .slice(0, 4);

  return { score, level, levelRu, verdict, verdictCode, rugPct, rugLevel, reasons: top, all: reasons, hardBlock };
}

function fmtAgeShort(min) {
  if (min < 60) return `${Math.round(min)}м`;
  if (min < 1440) return `${round(min / 60, 1)}ч`;
  return `${round(min / 1440, 1)}д`;
}
