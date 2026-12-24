/**
 * Axiom Discover — «лучший усилия» адаптер.
 *
 * У Axiom нет публичного бесплатного API (сайт за Cloudflare, нужна сессия).
 * Поэтому по умолчанию Discover берётся из data/discover.json (ручной список).
 * Если пользователь захочет автоматику — достаточно задать две переменные:
 *   AXIOM_DISCOVER_URL  — URL, который возвращает JSON со списком токенов Discover
 *                         (например, запрос из DevTools браузера на axiom.trade);
 *   AXIOM_COOKIE        — строка Cookie из того же браузера.
 * Пока переменных нет — функция молча возвращает null (никаких выдумок).
 */
import { fetchJson } from "../lib/http.mjs";

export async function discoverSetFromAxiom({ cookie = process.env.AXIOM_COOKIE, url = process.env.AXIOM_DISCOVER_URL } = {}) {
  if (!cookie || !url) return null;
  try {
    const j = await fetchJson(url, {
      headers: { cookie, accept: "application/json, text/plain, */*", origin: "https://axiom.trade", referer: "https://axiom.trade/" },
      retries: 0,
      timeoutMs: 10_000,
    });
    const list = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : Array.isArray(j?.tokens) ? j.tokens : [];
    const set = new Set();
    for (const t of list) {
      const mint = String(t?.mint || t?.address || t?.tokenAddress || t?.id || t?.token || "");
      if (mint.length >= 32 && mint.length <= 44) set.add(mint);
    }
    return set.size ? set : null;
  } catch {
    return null;
  }
}
