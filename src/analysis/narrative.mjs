/**
 * Поиск «горячего нарратива»: если сразу несколько свежих токенов в фидах
 * (трендовые пулы GeckoTerminal, boosts DexScreener) несут одно и то же слово
 * в тикере/названии — значит тема (мем/нарратив) сейчас разгоняется.
 *
 * Это эвристика на бесплатных данных (без X/Twitter API): сравниваем слова в
 * названиях токенов, шумовые/технические слова отбрасываем.
 */

// Шумовые/технические слова. Нарративные («AI», «CAT», «DOG», «MEME», «TRUMP»…) сюда НЕ входят.
const STOP = new Set([
  "SOL", "SOLANA", "PUMP", "FUN", "COIN", "TOKEN", "THE", "AND", "FOR", "OF", "IN", "ON", "TO", "X",
  "COM", "IO", "XYZ", "HTTP", "HTTPS", "WWW", "USD", "USDT", "USDC",
]);

/** Слова из тикера/названия (верхний регистр, только буквы/цифры, 2..15 символов). */
export function tokensOf(...texts) {
  const out = new Set();
  for (const text of texts) {
    for (const raw of String(text || "").toUpperCase().split(/[^A-Z0-9$]+/)) {
      const w = raw.replace(/\$/g, "");
      if (w.length < 2 || w.length > 15) continue;
      if (/^\d+$/.test(w)) continue;
      if (STOP.has(w)) continue;
      out.add(w);
    }
  }
  return out;
}

/**
 * Найти самый частый «нарратив» среди списка токенов.
 * @param {Array<{mint:string, symbol?:string, name?:string, hot?:boolean}>} items
 * @param {{minTokens?:number}} opts
 * @returns {{keyword:string, mints:string[], count:number}|null}
 */
export function findHotNarrative(items, { minTokens = 3 } = {}) {
  const counts = new Map(); // слово → Set(mint)
  for (const it of items || []) {
    if (!it || !it.mint) continue;
    for (const w of tokensOf(it.symbol, it.name)) {
      if (!counts.has(w)) counts.set(w, new Set());
      counts.get(w).add(it.mint);
    }
  }
  const ranked = [...counts.entries()]
    .filter(([, set]) => set.size >= minTokens)
    .sort((a, b) => b[1].size - a[1].size);
  if (!ranked.length) return null;
  const [keyword, mints] = ranked[0];
  return { keyword, mints: [...mints], count: mints.size };
}

/** Слова токена (для проверки, относится ли он к найденному нарративу). */
export function hasKeyword(item, keyword) {
  return tokensOf(item?.symbol, item?.name).has(String(keyword || "").toUpperCase());
}