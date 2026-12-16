/**
 * Сделки по токену → киты, уникальные кошельки, органический объём.
 *
 * Два источника:
 *   1) frontend-API pump.fun `/trades/all/{mint}` (бесплатно, без ключа, но эндпоинт
 *      неофициальный и может быть закрыт Cloudflare);
 *   2) Solana RPC: подписи bonding-curve + разбор инструкций pump.fun `buy`/`sell`
 *      (точные данные, но каждый getTransaction — отдельный запрос, поэтому лимит).
 *
 * Если оба недоступны — trades = null, и метрики, зависящие от сделок, честно
 * показываются как «n/a» (ничего не выдумываем).
 */
import crypto from "node:crypto";
import { getSignaturesForAddress, getTransaction } from "./rpc.mjs";
import { getRawTrades, normalizePumpTrade } from "./pumpfun.mjs";
import * as Gecko from "./geckoterminal.mjs";
import { num, round } from "../lib/http.mjs";

export const PUMP_PROGRAM = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";

const disc = (name) => crypto.createHash("sha256").update(`global:${name}`).digest().subarray(0, 8).toString("hex");
const DISC = {
  buy: disc("buy"),
  sell: disc("sell"),
  buyV2: disc("buy_v2"),
  sellV2: disc("sell_v2"),
};

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Мини-декодер base58 (без зависимостей). */
export function b58decode(str) {
  const s = String(str || "");
  if (!s) return Buffer.alloc(0);
  let n = 0n;
  for (const ch of s) {
    const i = B58.indexOf(ch);
    if (i < 0) throw new Error("bad base58");
    n = n * 58n + BigInt(i);
  }
  let hex = n.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  const body = n === 0n ? Buffer.alloc(0) : Buffer.from(hex, "hex");
  let pad = 0;
  while (pad < s.length && s[pad] === "1") pad++;
  return Buffer.concat([Buffer.alloc(pad), body]);
}

function keyOf(k) {
  if (!k) return "";
  return typeof k === "string" ? k : k.pubkey || "";
}

function collectIx(tx) {
  const out = [];
  const msg = tx?.transaction?.message;
  for (const ix of msg?.instructions || []) out.push(ix);
  for (const group of tx?.meta?.innerInstructions || []) {
    for (const ix of group?.instructions || []) out.push(ix);
  }
  return out;
}

/**
 * Разобрать одну транзакцию pump.fun в сделку.
 * Возвращает { user, side, sol, tokens, at, sig, src:"rpc" } или null.
 * Чистая функция — покрыта тестом test/parsers.test.mjs.
 */
export function parsePumpTradeTx(tx) {
  if (!tx || !tx.meta || tx.meta.err) return null;
  const keys = (tx.transaction?.message?.accountKeys || []).map(keyOf);
  if (!keys.length) return null;
  const payer = keys[0];
  const pre = tx.meta.preBalances || [];
  const post = tx.meta.postBalances || [];
  const fee = num(tx.meta.fee);

  for (const ix of collectIx(tx)) {
    const program = String(ix?.programId || ix?.program || "");
    if (program !== PUMP_PROGRAM && program !== "pump") continue;
    if (typeof ix?.data !== "string") continue;
    let bytes;
    try {
      bytes = b58decode(ix.data);
    } catch {
      continue;
    }
    if (!bytes || bytes.length < 16) continue;
    const d = bytes.subarray(0, 8).toString("hex");
    let side = null;
    let v2 = false;
    if (d === DISC.buy) side = "buy";
    else if (d === DISC.sell) side = "sell";
    else if (d === DISC.buyV2) { side = "buy"; v2 = true; }
    else if (d === DISC.sellV2) { side = "sell"; v2 = true; }
    else continue;

    const accs = (ix.accounts || []).map(keyOf);
    const user = (v2 ? accs[13] : accs[6]) || accs[6] || "";
    if (!user) continue;

    const amountRaw = Number(bytes.readBigUInt64LE(8)) / 1e6; // токены (6 знаков)
    let sol = null;
    const userIdx = keys.indexOf(user);
    if (user === payer && pre.length && post.length) {
      sol = Math.abs(Number(pre[0]) - Number(post[0]) - fee) / 1e9;
    } else if (userIdx >= 0 && pre.length > userIdx) {
      const delta = (Number(pre[userIdx]) - Number(post[userIdx])) / 1e9;
      sol = side === "buy" ? Math.max(0, delta) : Math.abs(Math.min(0, delta));
    }
    if (sol == null || !Number.isFinite(sol)) {
      // запасной вариант: max_sol_cost / min_sol_out из аргументов (u64 на смещении 16)
      sol = Number(bytes.readBigUInt64LE(16)) / 1e9;
    }
    return {
      user,
      side,
      sol: round(sol, 6),
      tokens: round(amountRaw, 4),
      at: num(tx.blockTime) * 1000 || 0,
      sig: tx.transaction?.signatures?.[0] || null,
      src: "rpc",
    };
  }
  return null;
}

/**
 * Нормализация сделки из GeckoTerminal (attributes пула).
 * SOL-объём = volume_in_usd / цена SOL (если цена SOL неизвестна — сделка не годится для китов).
 * Чистая функция — покрыта тестом test/parsers.test.mjs.
 */
export function normalizeGeckoTrade(a, { solUsd = 0, now = Date.now() } = {}) {
  if (!a || typeof a !== "object") return null;
  const user = String(a.tx_from_address || "").trim();
  if (!user) return null;
  const kind = String(a.kind || "").toLowerCase();
  const side = kind.includes("sell") ? "sell" : "buy";
  const volUsd = num(a.volume_in_usd);
  const sol = solUsd > 0 && volUsd > 0 ? round(volUsd / solUsd, 4) : 0;
  const tokensRaw = side === "buy" ? num(a.to_token_amount) : num(a.from_token_amount);
  const at = Date.parse(String(a.block_timestamp || "")) || 0;
  return { user, side, sol, tokens: round(tokensRaw, 4), at: at || now, sig: a.tx_hash || null, src: "gecko" };
}

/**
 * Получить сделки по токену. Три источника по очереди:
 *   1) frontend-API pump.fun `/trades/all/{mint}`;
 *   2) GeckoTerminal `/pools/{pool}/trades` (пул берём из кэша или ищем по минту);
 *   3) Solana RPC по bonding curve (нужен адрес кривой).
 * @param {string} mint
 * @param {{curve?:string|null, pool?:string|null, solUsd?:number, pumpLimit?:number, rpcLimit?:number, now?:number}} opts
 * @returns {Promise<{trades: Array|null, src: string}>}
 */
export async function getTrades(mint, { curve = null, pool = null, solUsd = 0, pumpLimit = 200, rpcLimit = 30, now = Date.now() } = {}) {
  /** Диагностика для логов: какой источник сработал / почему нет сделок. */
  const diag = { pump: 0, solUsd: round(solUsd, 2), pool: pool || null, geckoPool: null, attrs: 0, sigs: 0, parsed: 0 };
  // 1) frontend-API pump.fun — дёшево и быстро
  const raw = await getRawTrades(mint, pumpLimit);
  if (Array.isArray(raw) && raw.length) {
    const trades = raw.map((t) => normalizePumpTrade(t, { now })).filter(Boolean);
    diag.pump = trades.length;
    if (trades.length) return { trades, src: "pump", diag };
  }
  // 2) GeckoTerminal — работает без ключа, нужен адрес пула и цена SOL (для перевода объёма в SOL)
  if (solUsd > 0) {
    let poolAddr = pool;
    if (!poolAddr) {
      const pools = await Gecko.getTokenPools(mint);
      poolAddr = pools[0]?.pool || null;
    }
    diag.geckoPool = poolAddr;
    if (poolAddr) {
      const attrs = await Gecko.getPoolTrades(poolAddr);
      diag.attrs = attrs.length;
      const trades = attrs.map((a) => normalizeGeckoTrade(a, { solUsd, now })).filter(Boolean);
      if (trades.length) return { trades, src: "gecko", diag };
    }
  }
  // 3) RPC: подписи bonding curve → getTransaction → разбор инструкций
  const curveAddr = curve || diag.geckoPool;
  if (!curveAddr) return { trades: null, src: "none", diag };
  const sigs = await getSignaturesForAddress(curveAddr, { limit: rpcLimit });
  diag.sigs = sigs.length;
  if (!sigs.length) return { trades: null, src: "none", diag };
  const trades = [];
  for (const s of sigs) {
    const tx = await getTransaction(s.signature);
    const t = parsePumpTradeTx(tx);
    if (t) trades.push(t);
  }
  diag.parsed = trades.length;
  return trades.length ? { trades, src: "rpc", diag } : { trades: null, src: "none", diag };
}
