/**
 * HTTP-хелпер: таймауты, ретраи, вежливая пауза между запросами к одному хосту.
 * Никаких зависимостей — только встроенный fetch (Node 20+).
 */
export const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/** Минимальный интервал между запросами к хосту, мс (чтобы не получить бан/429). */
const HOST_GAP_MS = {
  "api.rugcheck.xyz": 350,
  "api.dexscreener.com": 180,
  "api.geckoterminal.com": 500,
  "frontend-api-v3.pump.fun": 200,
  "frontend-api.pump.fun": 200,
  "frontend-api-v2.pump.fun": 200,
  "client-api.pump.fun": 200,
  "api.mainnet-beta.solana.com": 120,
  default: 80,
};

const lastHit = new Map();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function politeDelay(url) {
  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    return;
  }
  const gap = HOST_GAP_MS[host] ?? HOST_GAP_MS.default;
  const prev = lastHit.get(host) || 0;
  const wait = prev + gap - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
}

/**
 * Запрос текста. Бросает Error со свойством status при HTTP-ошибке.
 * @param {string} url
 * @param {{timeoutMs?:number, headers?:Record<string,string>, retries?:number, method?:string, body?:string}} [opts]
 */
export async function fetchText(url, opts = {}) {
  const { timeoutMs = 12_000, headers = {}, retries = 1, method = "GET", body } = opts;
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      await politeDelay(url);
      const res = await fetch(url, {
        method,
        headers: { "user-agent": UA, accept: "application/json, text/plain, */*", ...headers },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} ${safeUrl(url)}`);
        err.status = res.status;
        err.body = text.slice(0, 200);
        err.retryAfter = Number(res.headers.get("retry-after")) || 0;
        // 4xx кроме 429 повторять бессмысленно
        if (res.status >= 400 && res.status < 500 && res.status !== 429) throw err;
        lastErr = err;
      } else {
        return text;
      }
    } catch (e) {
      // Сетевые ошибки undici приходят как «fetch failed» без подробностей —
      // добавляем причину (ENOTFOUND, ECONNRESET, таймаут и т.п.) в сообщение.
      if (e && !e.status) {
        const cause = e.cause?.code || e.cause?.message || (String(e.message).includes("timeout") ? "timeout" : "");
        if (cause && !String(e.message).includes(cause)) e.message = `${e.message} [${cause}]`;
      }
      lastErr = e;
      if (e && e.status >= 400 && e.status < 500 && e.status !== 429) break;
    }
    if (attempt < retries) {
      // 429 (лимит запросов): ждём заметно дольше; если сервер дал Retry-After — берём его
      const ra = Number(lastErr?.retryAfter) || 0;
      const wait = ra > 0 ? Math.min(ra, 15) * 1000 : lastErr?.status === 429 ? 1200 * (attempt + 1) : 350 * (attempt + 1);
      await sleep(wait);
    }
  }
  throw lastErr || new Error(`fetch failed ${safeUrl(url)}`);
}

/** Запрос JSON. */
export async function fetchJson(url, opts = {}) {
  const text = await fetchText(url, opts);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`bad JSON from ${safeUrl(url)}: ${text.slice(0, 80)}`);
  }
}

function safeUrl(u) {
  return String(u).replace(/api-key=[^&]+/i, "api-key=***");
}

/** Разбить массив на куски. */
export function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

export function round(v, digits = 2) {
  const p = 10 ** digits;
  return Math.round(v * p) / p;
}
