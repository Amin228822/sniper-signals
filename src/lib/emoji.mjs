/**
 * Telegram Premium (custom) эмодзи.
 *
 * В Bot API бот может отправлять кастомные эмодзи: HTML-тег
 * `<tg-emoji emoji-id="5368324170671202286">👍</tg-emoji>` (внутри — обычный эмодзи-фолбэк).
 * Карта «символ → emoji-id» лежит в data/emoji.json и заполняется tools/emoji-ids.mjs
 * по именам паков (t.me/addemoji/<name> → getStickerSet).
 * Если карта пустая или Telegram не принял разметку — сообщение уходит с обычными эмодзи.
 */
import { readJson } from "../config.mjs";

let cache = null;

/** Загрузить карту emoji → custom_emoji_id (только валидные числовые id). */
export function loadEmojiMap(file = "data/emoji.json", { fresh = false } = {}) {
  if (!fresh && cache) return cache;
  const j = readJson(file, {});
  const raw = j && typeof j === "object" && j.map && typeof j.map === "object" ? j.map : {};
  const clean = {};
  for (const [emoji, id] of Object.entries(raw)) {
    if (typeof emoji === "string" && emoji && /^\d{6,}$/.test(String(id))) clean[emoji] = String(id);
  }
  cache = clean;
  return clean;
}

/**
 * Обернуть эмодзи из карты в <tg-emoji>. Уже обёрнутые места не трогаем (идемпотентно).
 * @param {string} html
 * @param {Record<string,string>} [map]
 */
export function applyCustomEmoji(html, map = loadEmojiMap()) {
  let out = String(html ?? "");
  if (!map || !Object.keys(map).length) return out;
  const stash = [];
  out = out.replace(/<tg-emoji emoji-id="\d+">[\s\S]*?<\/tg-emoji>/g, (m) => {
    stash.push(m);
    return `\u0000${stash.length - 1}\u0000`;
  });
  for (const [emoji, id] of Object.entries(map)) {
    if (!emoji || !/^\d{6,}$/.test(String(id))) continue;
    out = out.split(emoji).join(`<tg-emoji emoji-id="${id}">${emoji}</tg-emoji>`);
  }
  out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[Number(i)]);
  return out;
}

/** Снять <tg-emoji> (фолбэк, если Telegram не принял разметку). */
export function stripCustomEmoji(html) {
  return String(html ?? "").replace(/<tg-emoji emoji-id="\d+">([\s\S]*?)<\/tg-emoji>/g, "$1");
}

/** Нормализация для сопоставления: убираем variation selector / ZWJ. */
export function normEmoji(s) {
  return String(s ?? "").replace(/[\uFE0E\uFE0F\u200D]/g, "");
}
