/**
 * Solana JSON-RPC. По умолчанию Helius (бесплатный ключ), иначе публичный RPC.
 * Используется только для ончейн-данных, которых нет в бесплатных API:
 *   • количество token-account'ов (фолбэк для «Холдеры»),
 *   • подписи/транзакции bonding curve (киты, уникальные кошельки — фолбэк).
 */
import { ENV } from "../config.mjs";
import { fetchJson } from "../lib/http.mjs";

export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

let reqId = 0;

export async function rpc(method, params, { timeoutMs = 15_000, retries = 1 } = {}) {
  const body = JSON.stringify({ jsonrpc: "2.0", id: ++reqId, method, params });
  const j = await fetchJson(ENV.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    timeoutMs,
    retries,
  });
  if (j && j.error) {
    const e = new Error(`RPC ${method}: ${j.error.message || "error"}`);
    e.rpc = j.error;
    throw e;
  }
  return j ? j.result : null;
}

export async function getTokenSupply(mint) {
  try {
    const r = await rpc("getTokenSupply", [mint]);
    return r?.value ? { amount: Number(r.value.amount), decimals: Number(r.value.decimals), uiAmount: Number(r.value.uiAmount) } : null;
  } catch {
    return null;
  }
}

/**
 * Сколько существует token-account'ов этого минта = число держателей (без нулевых).
 * Тяжёлый вызов, поэтому только как фолбэк, если RugCheck не отдал totalHolders.
 */
export async function countTokenAccounts(mint) {
  try {
    const list = await rpc(
      "getProgramAccounts",
      [
        TOKEN_PROGRAM,
        {
          encoding: "base64",
          dataSlice: { offset: 0, length: 0 },
          filters: [{ dataSize: 165 }, { memcmp: { offset: 0, bytes: mint } }],
        },
      ],
      { timeoutMs: 25_000, retries: 0 }
    );
    return Array.isArray(list) ? list.length : null;
  } catch {
    return null;
  }
}

export async function getSignaturesForAddress(address, { limit = 30 } = {}) {
  try {
    const r = await rpc("getSignaturesForAddress", [address, { limit }]);
    return Array.isArray(r) ? r : [];
  } catch {
    return [];
  }
}

/**
 * «Свежесть» кошелька по истории транзакций.
 * getSignaturesForAddress отдаёт подписи от новых к старым; если их меньше лимита —
 * последняя в списке и есть первая транзакция кошелька (знаем её время).
 * Если подписей ровно limit — история длиннее выборки (кошелёк не новый, capped=true).
 * @returns {Promise<{count:number, firstAt:number, capped:boolean}|null>}
 */
export async function walletHistory(address, { limit = 100 } = {}) {
  try {
    const r = await rpc("getSignaturesForAddress", [address, { limit }], { timeoutMs: 8000, retries: 0 });
    if (!Array.isArray(r)) return null;
    if (!r.length) return { count: 0, firstAt: 0, capped: false };
    const oldest = r[r.length - 1];
    return {
      count: r.length,
      firstAt: Number(oldest?.blockTime) * 1000 || 0,
      capped: r.length >= limit,
    };
  } catch {
    return null;
  }
}

/**
 * Доля «свежих» кошельков среди выборки (до maxWallets адресов).
 * Свежий = вся история ≤ 2 транзакций ИЛИ первая транзакция моложе freshHours.
 * Возвращает { pct, fresh, sampled } или null, если RPC не ответил ни по одному адресу.
 */
export async function freshWalletShare(wallets, { now = Date.now(), freshHours = 24, limit = 100, maxWallets = 6 } = {}) {
  const list = [...new Set((wallets || []).filter((w) => typeof w === "string" && w.length >= 32))].slice(0, maxWallets);
  if (!list.length) return null;
  let sampled = 0;
  let fresh = 0;
  for (const w of list) {
    const h = await walletHistory(w, { limit });
    if (!h) continue;
    sampled++;
    if (h.capped) continue; // длинная история — точно не новый
    const ageMs = h.firstAt ? now - h.firstAt : null;
    if (h.count <= 2 || (ageMs != null && ageMs < freshHours * 3_600_000)) fresh++;
  }
  if (!sampled) return null;
  return { pct: Math.round((fresh / sampled) * 1000) / 10, fresh, sampled };
}

export async function getTransaction(signature) {
  try {
    return await rpc("getTransaction", [signature, { maxSupportedTransactionVersion: 0, encoding: "jsonParsed", commitment: "confirmed" }]);
  } catch {
    return null;
  }
}

export async function getBalance(address) {
  try {
    const r = await rpc("getBalance", [address]);
    return r && Number.isFinite(Number(r.value)) ? Number(r.value) / 1e9 : null;
  } catch {
    return null;
  }
}
