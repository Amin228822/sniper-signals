/**
 * Объяснимый ИИ-скор риска v2 (0..100, чем больше — тем опаснее).
 *
 * Детерминированная модель: 14 факторов с весами, каждый фактор возвращает
 * баллы + «человеческое» пояснение (note) для новичка. Для неизвестных данных —
 * средний штраф (мы не делаем вид, что знаем). Строка «Вердикт: покупать — да»
 * в сообщениях не печатается: бот публикует только прошедшее фильтры, а блок
 * риска честно показывает, чем именно этот токен опасен.
 *
 * Сумма максимумов = RISK_MAX (193): liq/MC 20, liq$ 15, top-10 20, bundle 18,
 * creator 10, fresh 15, organic 16, holders 10, age 10, whalesFlow 12,
 * smartFlow 12, auth/LP 15, sync 8, momentum 12.
 */
import { clamp, round } from "../lib/http.mjs";

const MAX = {
  liqMc: 20,
  liqUsd: 15,
  top10: 22,
  bundle: 24,
  creator: 10,
  fresh: 22,
  organic: 16,
  holders: 10,
  age: 10,
  whalesFlow: 16,
  smartFlow: 16,
  auth: 15,
  sync: 8,
  momentum: 14,
};
export const RISK_MAX = Object.values(MAX).reduce((a, b) => a + b, 0);
/** Практическая шкала: 150 «сырых» баллов ≈ 100/100 (все 14 факторов на максимуме не бывают). */
const SCALE = 150;

const has = (v) => v != null && Number.isFinite(Number(v));

/** «чем меньше — тем хуже» (позитивные метрики). */
function lowerWorse(v, tiers, unknown) {
  if (!has(v)) return { points: unknown, known: false };
  const x = Number(v);
  for (const [limit, pts] of tiers) if (x < limit) return { points: pts, known: true };
  return { points: tiers[tiers.length - 1][1], known: true };
}

/** «чем больше — тем хуже» (негативные метрики). */
function higherWorse(v, tiers, unknown) {
  if (!has(v)) return { points: unknown, known: false };
  const x = Number(v);
  for (const [limit, pts] of tiers) if (x <= limit) return { points: pts, known: true };
  return { points: tiers[tiers.length - 1][1], known: true };
}

/**
 * @param {object} f факты по токену (см. src/facts.mjs + pipeline.mjs)
 */
export function riskScore(f = {}) {
  const reasons = [];
  const add = (label, detail, note, points, known = true) => {
    reasons.push({ label, detail, note, points, known });
    return { points, known };
  };

  // 1) Ликвидность / капитализация
  const liqMc = f.liqMcPct;
  const liqMcR = lowerWorse(liqMc, [[3, 20], [5, 15], [8, 9], [12, 4], [Infinity, 1]], 10);
  add("низкая ликвидность", `Liq/MC ${has(liqMc) ? `${round(liqMc, 1)}%` : "n/a"}`,
    "тонкий стакан: крупную продажу рынок не переварит без обвала", liqMcR.points, liqMcR.known);

  // 2) Абсолютная ликвидность
  const liqUsd = f.liqUsd;
  const liqR = lowerWorse(liqUsd, [[5_000, 15], [10_000, 10], [20_000, 6], [40_000, 2], [Infinity, 0]], 9);
  add("тонкая ликвидность", `$${has(liqUsd) ? Math.round(Number(liqUsd) / 1000) : "?"}k`,
    "маленькая подушка ликвидности легко испаряется", liqR.points, liqR.known);

  // 3) Концентрация топ-10 (без пула)
  const top10 = f.top10AdjustedPct;
  const top10R = lowerWorse(top10, [[12, 1], [18, 5], [25, 11], [35, 18], [Infinity, 22]], 12);
  add("концентрация топ-10", has(top10) ? `${round(top10, 1)}%` : "n/a",
    "10 крупнейших кошельков держат почти всё — могут обвалить цену", top10R.points, top10R.known);

  // 4) Бандлы / инсайдеры
  const bundlePct = f.bundlePct;
  const bundleR = lowerWorse(bundlePct, [[1, 0], [3, 5], [6, 11], [10, 16], [Infinity, 22]], 10);
  add("бандлы/кластеры", has(bundlePct) ? `${round(bundlePct, 1)}% supply` : "n/a",
    "связанные кошельки часто продают одновременно", bundleR.points, bundleR.known);

  // 5) Доля создателя
  const creatorPct = f.creatorPct;
  const creatorR = lowerWorse(creatorPct, [[1, 0], [3, 4], [7, 8], [Infinity, 10]], 5);
  add("доля создателя", has(creatorPct) ? `${round(creatorPct, 1)}% supply` : "n/a",
    "создатель может скинуть свои токены первым", creatorR.points, creatorR.known);

  // 6) Свежие кошельки (Fresh): новые адреса без истории среди крупных покупателей
  const fresh = f.freshWalletsPct;
  const freshR = higherWorse(fresh, [[10, 0], [25, 8], [40, 14], [60, 18], [Infinity, 22]], 10);
  add("свежие кошельки", has(fresh) ? `${Math.round(fresh)}% покупателей` : "n/a",
    "много кошельков без истории — признак ботов и мультиаккаунтов", freshR.points, freshR.known);

  // 7) Organic volume (объём без ботов/создателя/моющих)
  const organic = f.organicPct;
  const organicPts = !has(organic) ? 9 : organic >= 75 ? 1 : organic >= 55 ? 5 : organic >= 40 ? 9 : organic >= 30 ? 13 : 16;
  add("organic volume", has(organic) ? `${Math.round(organic)}%` : "n/a",
    "объём без ботов и создателя — честный интерес", organicPts, has(organic));

  // 8) Холдеры
  const holders = f.holders;
  const holdersR = lowerWorse(holders, [[120, 10], [300, 6], [700, 3], [Infinity, 1]], 6);
  add("мало холдеров", has(holders) ? `${Math.round(holders)}` : "n/a",
    "мало держателей — цену легко обвалить", holdersR.points, holdersR.known);

  // 9) Возраст
  const ageMin = f.ageMin;
  const ageR = lowerWorse(ageMin, [[30, 10], [60, 6], [180, 3], [480, 2], [Infinity, 1]], 5);
  add("молодой токен", has(ageMin) ? fmtAgeShort(ageMin) : "n/a",
    "совсем молодой токен — мало проверенной истории", ageR.points, ageR.known);

  // 10) Поток китов: держат или продают
  const wH = f.whalesHolding ?? null;
  const wS = f.whalesSelling ?? null;
  const whalesKnown = wH != null || wS != null;
  let whalesPts;
  if (!whalesKnown) whalesPts = 7;
  else if (Number(wS || 0) > Number(wH || 0)) whalesPts = 16;
  else if (Number(wS || 0) >= 1) whalesPts = 8;
  else whalesPts = 0;
  add("поток китов", whalesKnown ? `${wH ?? 0} держат · ${wS ?? 0} продают` : "n/a",
    "киты уже фиксируют прибыль — обычно это предвестник дампа", whalesPts, whalesKnown);

  // 11) Поток проверенных смарт-кошельков/KOL
  const smartBuyers = f.smartBuyers ?? null;
  const smartH = f.smartHolding ?? null;
  const smartS = f.smartSelling ?? null;
  let smartPts;
  if (smartBuyers == null) smartPts = 7;
  else if (Number(smartS || 0) >= 1) smartPts = 16;
  else if (Number(smartBuyers) === 0) smartPts = 10;
  else smartPts = 0;
  add("поток смарт/KOL", smartBuyers == null ? "n/a" : `${smartBuyers} купили · ${smartH ?? 0} держат · ${smartS ?? 0} продают`,
    "проверенные кошельки (KOL/смарт) зашли и держат — плюс; выходят — минус", smartPts, smartBuyers != null);

  // 12) Власти / LP
  const authActive = Boolean(f.mintAuthority) || Boolean(f.freezeAuthority);
  const lpLocked = f.lpLockedPct;
  let authPts;
  let authDetail;
  if (authActive) {
    authPts = 15;
    authDetail = "mint/freeze authority активны";
  } else if (!has(lpLocked)) {
    authPts = 6;
    authDetail = "LP lock n/a";
  } else {
    authPts = Number(lpLocked) < 50 ? 12 : Number(lpLocked) < 80 ? 6 : 0;
    authDetail = `LP locked ${round(lpLocked, 0)}%`;
  }
  add("власти/LP", authDetail, "создатель может печатать/заморозить токены или вытащить ликвидность", authPts, true);

  // 13) Social / On-chain Sync
  const sync = f.sync;
  const syncLow = sync === "LOW";
  const syncPts = syncLow ? 8 : sync === "MEDIUM" ? 4 : sync === "HIGH" ? 0 : 3;
  add("social/on-chain sync", sync ? String(sync) : "n/a", "соцсети шумят, а денег в ончейне нет",
    syncPts, Boolean(sync));

  // 14) Импульс/парабола цены за час
  const pc1h = f.priceChange1h;
  let momPts;
  if (!has(pc1h)) momPts = 5;
  else {
    const v = Number(pc1h);
    momPts = v > 300 ? 12 : v > 150 ? 8 : v < -50 ? 9 : 0;
  }
  add("импульс цены", has(pc1h) ? `${round(pc1h, 0)}% за 1ч` : "n/a", "цена уже улетела или уже слита — вход опасен",
    momPts, has(pc1h));

  const sum = reasons.reduce((s, r) => s + r.points, 0);
  const score = clamp(Math.round((sum / SCALE) * 100), 0, 100);

  const level = score <= 15 ? "low" : score <= 30 ? "moderate" : score <= 55 ? "elevated" : "high";
  const levelRu = level === "low" ? "низкий" : level === "moderate" ? "умеренный" : level === "elevated" ? "повышенный" : "высокий";

  // Риск рагпула: только «раг-факторы»: liq/MC, top-10, bundle, creator, LP, authorities
  const authRugPts = authActive ? MAX.auth : has(lpLocked) ? (Number(lpLocked) < 50 ? 12 : Number(lpLocked) < 80 ? 6 : 0) : 8;
  const rugMax = MAX.liqMc + MAX.top10 + MAX.bundle + MAX.creator + MAX.auth;
  const rugPct = clamp(
    Math.round(((liqMcR.points + top10R.points + bundleR.points + creatorR.points + authRugPts) / rugMax) * 100),
    0,
    100
  );
  const rugLevel = rugPct < 30 ? "низкий" : rugPct < 60 ? "средний" : "высокий";

  const hardBlock = authActive || syncLow;
  let verdictCode;
  if (hardBlock) verdictCode = "block";
  else if (score > 65) verdictCode = "avoid";
  else if (score > 45) verdictCode = "risky";
  else verdictCode = "buy";
  const verdict = hardBlock
    ? authActive
      ? "блок: активны mint/freeze authority"
      : "блок: Social/On-chain LOW (шум без денег)"
    : `${levelRu} риск`;

  const top = reasons
    .filter((r) => r.points > 0)
    .sort((a, b) => b.points - a.points)
    .slice(0, 5);

  return { score, level, levelRu, verdict, verdictCode, rugPct, rugLevel, reasons: top, all: reasons, hardBlock };
}

function fmtAgeShort(min) {
  if (min < 60) return `${Math.round(min)}м`;
  if (min < 1440) return `${round(min / 60, 1)}ч`;
  return `${round(min / 1440, 1)}д`;
}
