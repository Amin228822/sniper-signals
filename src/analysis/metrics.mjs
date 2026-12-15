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
export function computeWhales(trades, { kol = new Set(), tradeSol = 1, positionSol = 3, windowMin = 60, now = Date.now(), creator = null } = {}) {
  if (!Array.isArray(trades) || !trades.length) return { whales: null, whaleWallets: [], kols: null, kolWallets: [] };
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
  return { whales: whaleSet.size, whaleWallets: [...whaleSet].slice(0, 12), kols: kolSet.size, kolWallets: [...kolSet].slice(0, 12) };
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
