/**
 * Telegram Bot API (бесплатно, токен от @BotFather).
 * Сообщения уходят в канал HTML-разметкой без превью ссылок.
 */
import { ENV } from "./config.mjs";
import { fetchJson } from "./lib/http.mjs";

export async function tgApi(method, payload = {}, { token = ENV.telegramToken } = {}) {
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN не задан");
  const res = await fetchJson(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    retries: 2,
    timeoutMs: 15_000,
  });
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
 */
export async function sendSignal(html, { chatId = ENV.telegramChatId, disablePreview = true } = {}) {
  if (!chatId) throw new Error("TELEGRAM_CHAT_ID не задан");
  if (String(html).length > 4096) throw new Error("сообщение длиннее 4096 символов");
  return tgApi("sendMessage", {
    chat_id: chatId,
    text: html,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: Boolean(disablePreview) },
  });
}

/** Редактирование ранее отправленного сообщения (если понадобится обновлять цифры). */
export async function editSignal(chatId, messageId, html) {
  return tgApi("editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text: html,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
  });
}

/** Удалить сообщение бота (например, старый ИТОГ, когда пришёл новый сигнал). */
export async function deleteMessage(chatId, messageId) {
  return tgApi("deleteMessage", { chat_id: chatId, message_id: messageId });
}
