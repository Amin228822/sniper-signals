/**
 * Telegram Bot API (бесплатно, токен от @BotFather).
 * Сообщения уходят в канал HTML-разметкой без превью ссылок.
 */
import { ENV } from "./config.mjs";
import { fetchJson } from "./lib/http.mjs";
import { applyCustomEmoji, stripCustomEmoji } from "./lib/emoji.mjs";

const EMOJI_ERR = /emoji|entities|parse/i;

export async function tgApi(method, payload = {}, { token = ENV.telegramToken } = {}) {
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN не задан");
  let res;
  try {
    res = await fetchJson(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      retries: 2,
      timeoutMs: 15_000,
    });
  } catch (e) {
    // fetchJson бросает «HTTP 400 …», а настоящая причина — в теле ответа Telegram
    let desc = "";
    try {
      desc = JSON.parse(String(e.body || "{}")).description || "";
    } catch {
      /* не JSON */
    }
    const err = new Error(`Telegram ${method}: ${desc || e.message}`);
    err.status = e.status;
    err.description = desc;
    err.body = e.body;
    throw err;
  }
  if (!res || !res.ok) throw new Error(`Telegram ${method}: ${res?.description || "unknown error"}`);
  return res.result;
}

export async function getMe(opts = {}) {
  return tgApi("getMe", {}, opts);
}

export async function getChat(chatId = ENV.telegramChatId, opts = {}) {
  return tgApi("getChat", { chat_id: chatId }, opts);
}

/**
 * Отправить сигнал (HTML). Возвращает отправленное сообщение (message_id и т.д.).
 * Перед отправкой эмодзи из data/emoji.json оборачиваются в <tg-emoji> (Telegram Premium);
 * если Telegram не принял разметку — автоматический повтор с обычными эмодзи.
 */
export async function sendSignal(html, { chatId = ENV.telegramChatId, disablePreview = true, emojiMap = null, emoji = true } = {}) {
  if (!chatId) throw new Error("TELEGRAM_CHAT_ID не задан");
  if (String(html).length > 4096) throw new Error("сообщение длиннее 4096 символов");
  // emoji:false — не подменять эмодзи на Premium (например, закреплённые справки)
  const rich = emoji ? applyCustomEmoji(html, emojiMap || undefined) : String(html);
  const payload = { chat_id: chatId, parse_mode: "HTML", link_preview_options: { is_disabled: Boolean(disablePreview) } };
  try {
    return await tgApi("sendMessage", { ...payload, text: rich });
  } catch (e) {
    if (rich !== html && EMOJI_ERR.test(String(e.message))) {
      console.log("[tg] custom emoji не приняты:", String(e.message).slice(0, 200));
      return tgApi("sendMessage", { ...payload, text: stripCustomEmoji(html) });
    }
    throw e;
  }
}

/** Редактирование ранее отправленного сообщения (живая карточка / ИТОГ). */
export async function editSignal(chatId, messageId, html, { emojiMap = null } = {}) {
  const rich = applyCustomEmoji(html, emojiMap || undefined);
  const payload = { chat_id: chatId, message_id: messageId, parse_mode: "HTML", link_preview_options: { is_disabled: true } };
  try {
    return await tgApi("editMessageText", { ...payload, text: rich });
  } catch (e) {
    if (rich !== html && EMOJI_ERR.test(String(e.message))) {
      console.log("[tg] custom emoji не приняты (edit):", String(e.message).slice(0, 200));
      return tgApi("editMessageText", { ...payload, text: stripCustomEmoji(html) });
    }
    throw e;
  }
}

/** Удалить сообщение бота (например, старый ИТОГ, когда пришёл новый сигнал). */
export async function deleteMessage(chatId, messageId) {
  return tgApi("deleteMessage", { chat_id: chatId, message_id: messageId });
}
