#!/usr/bin/env node
/**
 * Chain Radar — Telegram-бот поддержки и меню.
 * Node.js 18+, CommonJS, без внешних зависимостей (только встроенный fetch).
 *
 * Возможности:
 *   • /start — меню: Support, VIP, «Открыть приложение» (Mini App);
 *   • поддержка: категория → сообщение → тикет админам; ответ админа (Reply) уходит пользователю;
 *   • VIP — заглушка (answerCallbackQuery с show_alert);
 *   • long polling getUpdates (timeout 30), переживает сетевые ошибки (пауза 3 с и повтор).
 *
 * Секреты — только в .env / переменных окружения. Токен не логируется.
 */
"use strict";

const fs = require("fs");
const path = require("path");

/* ---------------------------------------------------------------- .env */

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const raw = fs.readFileSync(file, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvFile(path.join(__dirname, ".env"));

const BOT_TOKEN = String(process.env.BOT_TOKEN || "").trim();
const ADMIN_IDS = new Set(
  String(process.env.ADMIN_IDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
);
const WEBAPP_URL = String(process.env.WEBAPP_URL || "").trim();
const VIP_STUB_TEXT = process.env.VIP_STUB_TEXT || "VIP-раздел скоро. Спасибо за интерес!";
const SUPPORT_BOT_NAME = process.env.SUPPORT_BOT_NAME || "Chain Radar Bot";
const CHANNEL_USERNAME = process.env.CHANNEL_USERNAME || "@Onchain_radar_alerts";

if (!BOT_TOKEN) {
  console.error("BOT_TOKEN не задан. Впиши токен в support-bot/.env (см. .env.example).");
  process.exit(1);
}

const API = `https://api.telegram.org/bot${BOT_TOKEN}`;

/* ------------------------------------------------------------ data.json */

const DATA_FILE = path.join(__dirname, "data.json");

function emptyData() {
  return { users: {}, tickets: [], adminMessages: {}, nextTicketId: 1, admins: [], updatedAt: "" };
}

let data = emptyData();

function loadData() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    data = {
      users: raw.users && typeof raw.users === "object" ? raw.users : {},
      tickets: Array.isArray(raw.tickets) ? raw.tickets : [],
      adminMessages: raw.adminMessages && typeof raw.adminMessages === "object" ? raw.adminMessages : {},
      nextTicketId: Number.isFinite(Number(raw.nextTicketId)) ? Number(raw.nextTicketId) : (raw.tickets || []).length + 1,
      admins: Array.isArray(raw.admins) ? raw.admins : [],
      updatedAt: String(raw.updatedAt || ""),
    };
  } catch {
    data = emptyData();
  }
  saveData();
}

function saveData() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), "utf8");
  } catch (e) {
    console.error("не смог сохранить data.json:", e.message);
  }
}

loadData();

let lastCommitAt = 0;

/**
 * Закоммитить support-bot/data.json через GitHub REST API (только при PERSIST_DATA=1 в Actions).
 * Нужно, чтобы админы/тикеты жили между перезапусками; по умолчанию выключено (гибрид: тикеты не в git).
 */
async function commitDataApi() {
  if (String(process.env.PERSIST_DATA || "") !== "1") return;
  const gh = process.env.GH_TOKEN || "";
  const repo = process.env.GITHUB_REPOSITORY || "";
  if (!gh || !repo) return;
  const nowMs = Date.now();
  if (nowMs - lastCommitAt < 2000) return;
  lastCommitAt = nowMs;
  try {
    data.updatedAt = new Date(nowMs).toISOString();
    const content = Buffer.from(JSON.stringify(data, null, 2) + "\n", "utf8").toString("base64");
    const req = async (method, p, body) => {
      const res = await fetch(`https://api.github.com${p}`, {
        method,
        headers: {
          authorization: `Bearer ${gh}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "content-type": "application/json",
          "user-agent": "support-bot",
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
      const t = await res.text();
      if (!res.ok) throw new Error(`${method} ${p} -> ${res.status} ${t.slice(0, 120)}`);
      return t ? JSON.parse(t) : null;
    };
    const rel = "support-bot/data.json";
    const cur = await req("GET", `/repos/${repo}/contents/${rel}?ref=main`).catch(() => null);
    await req("PUT", `/repos/${repo}/contents/${rel}`, {
      message: "chore(support): data.json [skip ci]",
      content,
      sha: cur ? cur.sha : undefined,
      branch: "main",
      committer: { name: "signal-bot", email: "signal-bot@users.noreply.github.com" },
    });
  } catch (e) {
    log("commitDataApi:", e.message);
  }
}

/* ----------------------------------------------------------- утилиты */

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function isAdmin(userId) {
  const id = String(userId);
  if (ADMIN_IDS.has(id)) return true;
  return (data.admins || []).map(String).includes(id);
}

/** Если ADMIN_IDS не задан — первый /start становится админом (bootstrap). */
async function maybeBootstrapAdmin(from) {
  if (ADMIN_IDS.size > 0 || (data.admins || []).length > 0) return;
  if (!from || !from.id) return;
  data.admins = [from.id];
  saveData();
  log("admin bootstrap: первый /start стал админом (ID не печатаю)");
  await commitDataApi();
}

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

/* --------------------------------------------------------- Telegram API */

async function api(method, payload) {
  const res = await fetch(`${API}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload || {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* не JSON */
  }
  if (!json || !json.ok) {
    const err = new Error(`Telegram ${method}: ${(json && json.description) || text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return json.result;
}

/* -------------------------------------------------------- клавиатуры */

function mainMenuText() {
  return (
    `👋 <b>Добро пожаловать в ${escapeHtml(SUPPORT_BOT_NAME)}</b>\n\n` +
    `Это технический бот канала <b>${escapeHtml(CHANNEL_USERNAME)}</b>. Здесь публикуются алерты по дипам Solana с ончейн-разбором: киты, KOL, объём, Supply, кластеры и ИИ-оценка риска.\n\n` +
    `⚠️ Это аналитика, а не финансовая рекомендация. Мемкоины крайне рискованны (NFA / DYOR).\n\n` +
    `Выбери действие ниже 👇`
  );
}

function mainMenuKeyboard() {
  const appButton = WEBAPP_URL
    ? { text: "🚀 Открыть приложение", web_app: { url: WEBAPP_URL } }
    : { text: "🚀 Открыть приложение", callback_data: "webapp:soon" };
  return {
    inline_keyboard: [
      [
        { text: "🛠 Support", callback_data: "menu:support" },
        { text: "💎 VIP", callback_data: "vip:click" },
      ],
      [appButton],
    ],
  };
}

const SUPPORT_CATEGORIES = [
  ["🐛 Баг / ошибка в боте", "bug"],
  ["📡 Проблема с сигналами", "signals"],
  ["💳 Оплата / VIP", "payment"],
  ["❓ Вопрос по функционалу", "question"],
  ["✍️ Другое", "other"],
];

const CATEGORY_LABELS = {
  bug: "Баг / ошибка в боте",
  signals: "Проблема с сигналами",
  payment: "Оплата / VIP",
  question: "Вопрос по функционалу",
  other: "Другое",
};

function supportMenuText() {
  return "🛠 <b>Поддержка</b>\n\nВыбери тему обращения:";
}

function supportMenuKeyboard() {
  const rows = SUPPORT_CATEGORIES.map(([text, code]) => [{ text, callback_data: `support:cat:${code}` }]);
  rows.push([{ text: "⬅️ Назад", callback_data: "menu:main" }]);
  return { inline_keyboard: rows };
}

function problemPromptKeyboard() {
  return { inline_keyboard: [[{ text: "⬅️ Назад", callback_data: "menu:support" }]] };
}

const PROBLEM_TEXT = "✍️ Опиши проблему <b>одним сообщением</b>.\nАдмин ответит тебе прямо здесь, в этом чате.";

const MAX_RUNTIME_MIN = Math.max(0, Number(process.env.SUPPORT_MAX_RUNTIME_MIN || 0));
if (MAX_RUNTIME_MIN > 0) {
  setTimeout(() => {
    log(`[support] время вышло (${MAX_RUNTIME_MIN} мин) — выходим`);
    process.exit(0);
  }, MAX_RUNTIME_MIN * 60_000);
}

/* ------------------------------------------------------ отправка / правка */

async function sendMainMenu(chatId) {
  return api("sendMessage", {
    chat_id: chatId,
    text: mainMenuText(),
    parse_mode: "HTML",
    reply_markup: mainMenuKeyboard(),
    disable_web_page_preview: true,
  });
}

async function editMessage(chatId, messageId, text, keyboard) {
  try {
    await api("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      reply_markup: keyboard,
      disable_web_page_preview: true,
    });
  } catch (e) {
    // «message is not modified» — не ошибка: пользователь нажал ту же кнопку
    if (!/not modified/i.test(e.message)) throw e;
  }
}

async function answerCallback(callbackId, text, alert) {
  try {
    await api("answerCallbackQuery", {
      callback_query_id: callbackId,
      text: text ? String(text).slice(0, 200) : undefined,
      show_alert: Boolean(alert),
    });
  } catch (e) {
    log("answerCallbackQuery:", e.message);
  }
}

/* ------------------------------------------------------------ состояния */

function getUserState(userId) {
  return data.users[String(userId)] || { step: "idle", category: null };
}

function setUserState(userId, state) {
  data.users[String(userId)] = state;
  saveData();
  void commitDataApi();
}

/* ------------------------------------------------------- callback_query */

async function handleCallback(q) {
  const msg = q.message;
  const chatId = msg && msg.chat ? msg.chat.id : q.from.id;
  const messageId = msg ? msg.message_id : null;
  const d = String(q.data || "");

  if (d === "menu:main") {
    setUserState(q.from.id, { step: "idle", category: null });
    if (messageId) await editMessage(chatId, messageId, mainMenuText(), mainMenuKeyboard());
    else await sendMainMenu(chatId);
    await answerCallback(q.id);
    return;
  }

  if (d === "menu:support") {
    setUserState(q.from.id, { step: "idle", category: null });
    await maybeBootstrapAdmin(q.from);
    if (messageId) await editMessage(chatId, messageId, supportMenuText(), supportMenuKeyboard());
    else await api("sendMessage", { chat_id: chatId, text: supportMenuText(), parse_mode: "HTML", reply_markup: supportMenuKeyboard() });
    await answerCallback(q.id);
    return;
  }

  if (d.startsWith("support:cat:")) {
    const category = d.slice("support:cat:".length);
    setUserState(q.from.id, { step: "waiting_problem", category });
    if (messageId) await editMessage(chatId, messageId, PROBLEM_TEXT, problemPromptKeyboard());
    else await api("sendMessage", { chat_id: chatId, text: PROBLEM_TEXT, parse_mode: "HTML", reply_markup: problemPromptKeyboard() });
    await answerCallback(q.id);
    return;
  }

  if (d === "vip:click") {
    await answerCallback(q.id, VIP_STUB_TEXT, true);
    return;
  }

  if (d === "webapp:soon") {
    await answerCallback(q.id, "Скоро");
    return;
  }

  await answerCallback(q.id);
}

/* ----------------------------------------------------- тикет в поддержку */

async function createTicket(msg, state) {
  const raw = String(msg.text || msg.caption || "").trim();
  const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
  const hasDoc = Boolean(msg.document);
  const text = (raw || (hasPhoto || hasDoc ? "[вложение без описания]" : "")).slice(0, 2000) || "[пустое сообщение]";
  const ticket = {
    id: data.nextTicketId++,
    userId: msg.from.id,
    username: msg.from.username || "",
    category: state.category || "other",
    text,
    createdAt: new Date().toISOString(),
    status: "open",
  };
  data.tickets.push(ticket);

  const catLabel = CATEGORY_LABELS[ticket.category] || ticket.category;
  const adminText =
    `🆘 <b>Новый тикет #${ticket.id}</b>\n` +
    `Пользователь: ${ticket.username ? "@" + escapeHtml(ticket.username) : "без username"} (ID: ${ticket.userId})\n` +
    `Категория: ${escapeHtml(catLabel)}\n` +
    `Сообщение:\n${escapeHtml(ticket.text)}\n\n` +
    `↩️ Ответь <b>Reply</b> на это сообщение — ответ уйдёт пользователю.`;

  for (const adminId of ADMIN_IDS) {
    try {
      if (hasPhoto || hasDoc) {
        const caption = `🆘 Тикет #${ticket.id}: вложение от пользователя`;
        if (hasPhoto) await api("sendPhoto", { chat_id: adminId, photo: msg.photo[msg.photo.length - 1].file_id, caption });
        else await api("sendDocument", { chat_id: adminId, document: msg.document.file_id, caption });
      }
      const sent = await api("sendMessage", { chat_id: adminId, text: adminText, parse_mode: "HTML" });
      data.adminMessages[String(sent.message_id)] = { ticketId: ticket.id, userId: ticket.userId, username: ticket.username };
    } catch (e) {
      log("не смог отправить тикет админу", adminId, e.message);
    }
  }
  saveData();
  await commitDataApi();

  await api("sendMessage", { chat_id: msg.chat.id, text: "✅ Сообщение отправлено в поддержку. Ожидай ответа здесь." });
  return ticket;
}

/* --------------------------------------------------- ответ админа (Reply) */

async function handleAdminReply(msg) {
  const mapping = data.adminMessages[String(msg.reply_to_message.message_id)];
  if (!mapping) {
    if (isAdmin(msg.from.id)) {
      await api("sendMessage", { chat_id: msg.chat.id, text: "⏳ Этот тикет устарел (бот перезапускался) — попроси пользователя написать заново." }).catch(() => {});
      return true;
    }
    return false;
  }
  const ticket = data.tickets.find((t) => t.id === mapping.ticketId);
  const who = ticket && ticket.username ? `@${ticket.username}` : `ID ${mapping.userId}`;

  try {
    const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
    const hasDoc = Boolean(msg.document);
    if (hasPhoto) {
      const caption = msg.caption ? `💬 <b>Ответ поддержки:</b>\n${escapeHtml(msg.caption)}` : "💬 <b>Ответ поддержки:</b>";
      await api("sendPhoto", { chat_id: mapping.userId, photo: msg.photo[msg.photo.length - 1].file_id, caption, parse_mode: "HTML" });
    } else if (hasDoc) {
      const caption = msg.caption ? `💬 <b>Ответ поддержки:</b>\n${escapeHtml(msg.caption)}` : "💬 <b>Ответ поддержки:</b>";
      await api("sendDocument", { chat_id: mapping.userId, document: msg.document.file_id, caption, parse_mode: "HTML" });
    } else if (msg.text) {
      await api("sendMessage", {
        chat_id: mapping.userId,
        text: `💬 <b>Ответ поддержки:</b>\n${escapeHtml(msg.text)}`,
        parse_mode: "HTML",
      });
    } else {
      return true; // стикер/голосовое и т.п. — не пересылаем
    }
  } catch (e) {
    await api("sendMessage", { chat_id: msg.chat.id, text: `⚠️ Не смог отправить пользователю: ${escapeHtml(e.message)}` }).catch(() => {});
    return true;
  }

  if (ticket) ticket.status = "answered";
  saveData();
  await commitDataApi();
  await api("sendMessage", {
    chat_id: msg.chat.id,
    text: `✅ Отправлено пользователю ${escapeHtml(who)} (тикет #${mapping.ticketId})`,
  }).catch(() => {});
  return true;
}

/* ------------------------------------------------------------- message */

async function handleMessage(msg) {
  const from = msg.from;
  if (!from || from.is_bot) return;
  const chatId = msg.chat.id;

  // 1) ответ админа на сообщение-тикет
  if (isAdmin(from.id) && msg.reply_to_message) {
    const handled = await handleAdminReply(msg);
    if (handled) return;
  }

  const text = String(msg.text || "").trim();

  // 2) команды
  if (text.startsWith("/start")) {
    setUserState(from.id, { step: "idle", category: null });
    await maybeBootstrapAdmin(from);
    await sendMainMenu(chatId);
    return;
  }
  if (text === "/help") {
    await api("sendMessage", { chat_id: chatId, text: "Команды: /start — меню. Поддержка — кнопка 🛠 Support.", parse_mode: "HTML" });
    return;
  }

  // 3) ожидание описания проблемы
  const state = getUserState(from.id);
  if (state.step === "waiting_problem") {
    await createTicket(msg, state);
    setUserState(from.id, { step: "idle", category: null });
    return;
  }

  // 4) всё остальное — показываем меню (подсказка)
  await sendMainMenu(chatId);
}

/* -------------------------------------------------------------- polling */

async function handleUpdate(update) {
  if (update.callback_query) return handleCallback(update.callback_query);
  if (update.message) return handleMessage(update.message);
  return undefined;
}

let offset = 0;
let running = true;

async function poll() {
  while (running) {
    try {
      const updates = await api("getUpdates", {
        offset: offset || undefined,
        timeout: 30,
        allowed_updates: ["message", "callback_query"],
      });
      for (const update of updates || []) {
        offset = update.update_id + 1;
        try {
          await handleUpdate(update);
        } catch (e) {
          log("ошибка обработки update:", e.message);
        }
      }
    } catch (e) {
      if (!running) break;
      log("poll error:", e.message, "— пауза 3 с");
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

process.on("SIGINT", () => {
  running = false;
  log("остановлен (SIGINT)");
  process.exit(0);
});
process.on("unhandledRejection", (e) => log("unhandledRejection:", e && e.message ? e.message : e));

log(
  `${SUPPORT_BOT_NAME}: запуск polling`,
  `| админов: ${ADMIN_IDS.size + (data.admins || []).length}`,
  `| persist: ${String(process.env.PERSIST_DATA || "0")}`,
  `| Mini App: ${WEBAPP_URL ? "да" : "нет (webapp:soon)"}`
);
poll();
