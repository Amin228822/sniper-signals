/**
 * Метрики «поверх данных»: наблюдатели (👁), киты/инфлюенсеры, органический объём,
 * Social Heat / On-chain Flow / Sync. Всё считается только из реально полученных
 * данных; если данных нет — возвращается null (в сообщении будет «n/a»).
 */
import { clamp, num, round } from "../lib/http.mjs";

export function inWindow(trades, windowMin, now = Date.now()) {
  const from = now - windowMin * 60_000;
  return (Array.isArray(trades) ? trades : []).filter((t) => Number.isFinite(t.at) && t.at >= from && t.at <= now + 60_000);
}

/**
 * 👁 «наблюдают» = уникальные кошельки, которые торговали токеном за окно (5 мин).
 * Это не просмотры страницы Axiom (их API закрыт), а честная активная аудитория.
 */
export function computeWatchers(trades, { windowMin = 5, now = Date.now() } = {}) {
  if (!Array.isArray(trades) || !trades.length) return { watchers: null, uniqueBuyers: null, buys: null, sells: null };
  const win = inWindow(trades, windowMin, now);
  const traders = new Set();
  const buyers = new Set();
  let buys = 0;
  let sells = 0;
  for (const t of win) {
    if (!t.user) continue;
    traders.add(t.user);
    if (t.side === "buy") {
      buyers.add(t.user);
      buys++;
    } else {
      sells++;
    }
  }
  return { watchers: traders.size, uniqueBuyers: buyers.size, buys, sells };
}

/**
 * Киты (крупные кошельки) и инфлюенсеры (KOL из data/kol.json), которые ЗАШЛИ (купили).
 * Кит = покупка на сумму ≥ tradeSol SOL или нетто-позиция ≥ positionSol SOL за окно.
 */
export function computeWhales(trades, { kol = new Set(), smart = new Set(), tradeSol = 1, positionSol = 3, windowMin = 60, now = Date.now(), creator = null } = {}) {
  if (!Array.isArray(trades) || !trades.length) {
    return {
      whales: null, whaleWallets: [], whalesHolding: null, whalesSelling: null,
      kols: null, kolWallets: [], kolsHolding: null, kolsSelling: null,
      smartBuyers: null, smartWallets: [], smartHolding: null, smartSelling: null,
    };
  }
  const win = inWindow(trades, windowMin, now);
  const net = new Map();
  for (const t of win) {
    if (!t.user) continue;
    const signed = t.side === "buy" ? num(t.sol) : -num(t.sol);
    net.set(t.user, (net.get(t.user) || 0) + signed);
  }
  const whaleSet = new Set();
  for (const t of win) {
    if (t.side === "buy" && num(t.sol) >= tradeSol) whaleSet.add(t.user);
  }
  for (const [wallet, value] of net) {
    if (value >= positionSol) whaleSet.add(wallet);
  }
  if (creator) whaleSet.delete(creator);
  const kolSet = new Set();
  for (const t of win) {
    if (t.side === "buy" && kol.has(t.user)) kolSet.add(t.user);
  }
  // Поток «держат / продают»: продал ≥ 50% купленного → активно продаёт (selling).
  const flows = new Map();
  for (const t of win) {
    if (!t.user) continue;
    const f = flows.get(t.user) || { buy: 0, sell: 0 };
    if (t.side === "buy") f.buy += num(t.sol);
    else f.sell += num(t.sol);
    flows.set(t.user, f);
  }
  const isSelling = (w) => {
    const f = flows.get(w);
    return Boolean(f) && f.sell > 0 && f.sell >= 0.5 * f.buy;
  };
  const countFlow = (set) => {
    let holding = 0;
    let selling = 0;
    for (const w of set) {
      if (isSelling(w)) selling++;
      else holding++;
    }
    return { holding, selling };
  };
  const whaleFlow = countFlow(whaleSet);
  const kolFlow = countFlow(kolSet);
  const smartSet = new Set();
  for (const t of win) {
    if (t.side === "buy" && smart && typeof smart.has === "function" && smart.has(t.user)) smartSet.add(t.user);
  }
  const smartFlow = countFlow(smartSet);
  return {
    whales: whaleSet.size,
    whaleWallets: [...whaleSet].slice(0, 12),
    whalesHolding: whaleFlow.holding,
    whalesSelling: whaleFlow.selling,
    kols: kolSet.size,
    kolWallets: [...kolSet].slice(0, 12),
    kolsHolding: kolFlow.holding,
    kolsSelling: kolFlow.selling,
    smartBuyers: smartSet.size,
    smartWallets: [...smartSet].slice(0, 12),
    smartHolding: smartFlow.holding,
    smartSelling: smartFlow.selling,
  };
}

/**
 * Organic volume, %: доля объёма без создателя, бандл/инсайдер-кошельков и «моющих»
 * кошельков (много сделок или быстрый round-trip buy→sell).
 */
export function computeOrganic(trades, { creator = null, insiderOwners = [], windowMin = 60, now = Date.now(), washWindowSec = 120 } = {}) {
  if (!Array.isArray(trades) || !trades.length) return null;
  const win = inWindow(trades, windowMin, now);
  if (!win.length) return null;
  const insiders = new Set(insiderOwners);
  const byUser = new Map();
  for (const t of win) {
    const arr = byUser.get(t.user) || [];
    arr.push(t);
    byUser.set(t.user, arr);
  }
  const wash = new Set();
  for (const [user, arr] of byUser) {
    if (arr.length > 8) {
      wash.add(user);
      continue;
    }
    const sorted = arr.slice().sort((a, b) => a.at - b.at);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].side !== sorted[i - 1].side && sorted[i].at - sorted[i - 1].at <= washWindowSec * 1000) {
        wash.add(user);
        break;
      }
    }
  }
  let total = 0;
  let bad = 0;
  for (const t of win) {
    const vol = num(t.sol);
    total += vol;
    if ((creator && t.user === creator) || insiders.has(t.user) || wash.has(t.user)) bad += vol;
  }
  if (total <= 0) return null;
  return round(clamp(((total - bad) / total) * 100, 0, 100), 1);
}

/**
 * PNL% если войти по entryMc и выйти по valueMc (например, по максимуму после сигнала).
 * @returns {number|null}
 */
export function pnlPct(entryMc, valueMc) {
  const e = num(entryMc);
  const v = num(valueMc);
  if (!(e > 0) || !(v > 0)) return null;
  return round(((v - e) / e) * 100, 1);
}

/**
 * Профиль трейдеров в окне (по сделкам) — «живой» график или ботовый:
 *   • wallets / tradesPerWallet — много сделок от пары кошельков = бот/моющий;
 *   • topWalletSharePct — доля объёма у одного кошелька (у живого токена размазана);
 *   • earlyHolders — кошельки, купившие в первые earlyMin минут после создания и
 *     НЕ продавшие (держат ≥ 40% купленного) = «смарт-мани»/ранние покупатели;
 *   • topBuyers — крупнейшие покупатели (для проверки «свежести» кошельков через RPC).
 */
export function computeTraderProfile(trades, { windowMin = 60, now = Date.now(), creator = null, tokenCreatedAt = 0, earlyMin = 5, minBuySol = 0.2, maxSellRatio = 0.6 } = {}) {
  if (!Array.isArray(trades) || !trades.length) return null;
  // «Ранние и держат» считаем по всей выборке сделок (включая первые минуты после создания),
  // а активность за окно (кошельки/сделки на кошелёк/доля топа) — только по свежим сделкам.
  const all = trades.filter((t) => Number.isFinite(t.at) && t.at <= now + 60_000);
  if (!all.length) return null;
  const per = new Map();
  let startAt = 0;
  for (const t of all) {
    if (!t.user) continue;
    const sol = num(t.sol);
    if (!startAt || t.at < startAt) startAt = t.at;
    const p = per.get(t.user) || { trades: 0, buySol: 0, sellSol: 0, firstBuyAt: 0 };
    p.trades++;
    if (t.side === "buy") {
      p.buySol += sol;
      if (!p.firstBuyAt || t.at < p.firstBuyAt) p.firstBuyAt = t.at;
    } else {
      p.sellSol += sol;
    }
    per.set(t.user, p);
  }
  const win = inWindow(trades, windowMin, now);
  const winPer = new Map();
  let winTotal = 0;
  let winCount = 0;
  for (const t of win) {
    if (!t.user) continue;
    const sol = num(t.sol);
    winTotal += sol;
    winCount++;
    winPer.set(t.user, (winPer.get(t.user) || 0) + sol);
  }
  const wallets = winPer.size || per.size;
  if (!wallets) return null;
  let topVol = 0;
  for (const v of winPer.values()) if (v > topVol) topVol = v;
  // Если выборка сделок НЕ покрывает первые минуты жизни токена (Gecko отдаёт ≤300 последних сделок,
  // а токену уже час и больше), «ранними» считаем первые earlyMin минут выборки — иначе у таких
  // токенов метрика была бы структурно 0 (и фильтр minSmartMoney резал бы всё).
  const created = num(tokenCreatedAt) || startAt;
  const coversBirth = startAt <= created + earlyMin * 60_000;
  const start = coversBirth ? created : startAt;
  const early = [];
  for (const [user, p] of per) {
    if (creator && user === creator) continue;
    if (!p.firstBuyAt || p.firstBuyAt - start > earlyMin * 60_000) continue;
    if (p.buySol < minBuySol) continue;
    if (p.sellSol >= p.buySol * maxSellRatio) continue; // продал — не «держит»
    early.push({ user, buySol: round(p.buySol, 2) });
  }
  early.sort((a, b) => b.buySol - a.buySol);
  const topBuyers = [...per.entries()]
    .filter(([user, p]) => p.buySol > 0 && user !== creator)
    .sort((a, b) => b[1].buySol - a[1].buySol)
    .slice(0, 10)
    .map(([user]) => user);
  return {
    wallets,
    tradesPerWallet: round(winCount / winPer.size || 0, 2) || null,
    topWalletSharePct: winTotal > 0 ? round((topVol / winTotal) * 100, 1) : null,
    earlyHolders: early.length,
    earlyWallets: early.slice(0, 12).map((x) => x.user),
    topBuyers,
  };
}

/**
 * Social Heat (0..100) из измеримых бесплатных сигналов:
 *   • boosts DexScreener (активные продвижения токена) — вес 0.6;
 *   • комментарии pump.fun (reply_count) — вес 0.4;
 *   • наличие соцсетей/сайта — до +9.
 * X/Twitter API платный, поэтому «твиты» сюда не входят: показывает только то,
 * что реально измерено.
 */
export function computeSocialHeat({ boostsTotal = null, replies = null, links = 0 } = {}) {
  const inputs = [];
  let sum = 0;
  let wsum = 0;
  if (boostsTotal != null) {
    sum += clamp(num(boostsTotal) / 50, 0, 1) * 0.6;
    wsum += 0.6;
    inputs.push(`boosts ${num(boostsTotal)}`);
  }
  if (replies != null) {
    sum += clamp(num(replies) / 100, 0, 1) * 0.4;
    wsum += 0.4;
    inputs.push(`comments ${num(replies)}`);
  }
  if (!wsum) return { socialHeat: null, inputs: [] };
  const heat = clamp((sum / wsum) * 100 + Math.min(num(links), 3) * 3, 0, 100);
  return { socialHeat: Math.round(heat), inputs };
}

/**
 * On-chain Flow (0..100) — реальные деньги: уникальные покупатели, сделки за 5 мин,
 * объём/капитализация за 5 мин, перекос buy/sell.
 */
export function computeOnChainFlow({ market = null, watchers = null } = {}) {
  const inputs = [];
  let sum = 0;
  let wsum = 0;
  const buyers = watchers?.uniqueBuyers ?? null;
  if (buyers != null) {
    sum += clamp(num(buyers) / 60, 0, 1) * 0.35;
    wsum += 0.35;
    inputs.push(`buyers5m ${buyers}`);
  }
  const buys5 = market?.txns?.buys5;
  const sells5 = market?.txns?.sells5;
  if (buys5 != null && sells5 != null) {
    const txns = num(buys5) + num(sells5);
    sum += clamp(txns / 80, 0, 1) * 0.2;
    wsum += 0.2;
    inputs.push(`txns5m ${txns}`);
    const ratio = txns > 0 ? num(buys5) / txns : 0.5;
    sum += clamp((ratio - 0.5) / 0.5, 0, 1) * 0.15;
    wsum += 0.15;
  }
  const mc = num(market?.mcUsd);
  if (mc > 0 && market?.vol?.m5 != null) {
    const ratio = num(market.vol.m5) / mc;
    sum += clamp(ratio / 0.15, 0, 1) * 0.3;
    wsum += 0.3;
    inputs.push(`vol5m/mc ${(ratio * 100).toFixed(1)}%`);
  }
  if (!wsum) return { onChainFlow: null, inputs: [] };
  return { onChainFlow: Math.round((sum / wsum) * 100), inputs };
}

/**
 * Social-Onchain Sync: HIGH / MEDIUM / LOW / null.
 * LOW = красный флаг: соцсети шумят (≥70), а денег в ончейне мало (≤35).
 */
export function syncLevel(socialHeat, onChainFlow) {
  if (socialHeat == null || onChainFlow == null) return { sync: null, flag: false };
  if (socialHeat >= 70 && onChainFlow <= 35) return { sync: "LOW", flag: true };
  const diff = socialHeat - onChainFlow;
  if (Math.abs(diff) <= 25) return { sync: "HIGH", flag: false };
  return { sync: "MEDIUM", flag: false };
}
