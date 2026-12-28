#!/usr/bin/env node
/**
 * Отправить и закрепить справочные сообщения в канале (режим `pin` workflow / ручной запуск).
 * Идемпотентно: отправленное хранится в data/pinned.json (в Actions — коммит через API).
 *   node tools/post-pinned.mjs [howto|glossary|risk|day] [--force]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ENV, ROOT } from "../src/config.mjs";
import { PINNED } from "../src/content/pinned.mjs";
import { sendSignal, tgApi } from "../src/telegram.mjs";

const chatId = ENV.telegramChatId;
if (!chatId) {
  console.error("TELEGRAM_CHAT_ID не задан");
  process.exit(1);
}

const file = path.join(ROOT, "data", "pinned.json");
let doc = { posted: {} };
try {
  if (existsSync(file)) doc = JSON.parse(readFileSync(file, "utf8"));
} catch {
  /* пусто */
}
doc.posted = doc.posted && typeof doc.posted === "object" ? doc.posted : {};
const force = process.argv.includes("--force") || process.env.PIN_FORCE === "1";
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));

async function commitFile(rel, content, message) {
  const gh = process.env.GH_TOKEN || "";
  const repo = process.env.GITHUB_REPOSITORY || "";
  if (!gh || !repo) return false;
  const req = async (method, p, body) => {
    const res = await fetch(`https://api.github.com${p}`, {
      method,
      headers: { authorization: `Bearer ${gh}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "content-type": "application/json", "user-agent": "post-pinned" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const t = await res.text();
    if (!res.ok) throw new Error(`${method} ${p} -> ${res.status} ${t.slice(0, 120)}`);
    return t ? JSON.parse(t) : null;
  };
  const cur = await req("GET", `/repos/${repo}/contents/${rel}?ref=main`).catch(() => null);
  const b64 = Buffer.from(content, "utf8").toString("base64");
  if (cur && String(cur.content || "").replace(/\n/g, "") === b64) return false;
  await req("PUT", `/repos/${repo}/contents/${rel}`, { message, content: b64, sha: cur ? cur.sha : undefined, branch: "main", committer: { name: "signal-bot", email: "signal-bot@users.noreply.github.com" } });
  return true;
}

for (const block of PINNED) {
  if (only.length && !only.includes(block.key)) continue;
  if (doc.posted[block.key] && !force) {
    console.log(`[pin] ${block.key}: уже закреплён (msg ${doc.posted[block.key]}) — пропускаю`);
    continue;
  }
  if (block.html.length > 4096) {
    console.log(`[pin] ${block.key}: длина ${block.html.length} > 4096 — пропускаю`);
    continue;
  }
  try {
    // Закрепы отправляем БЕЗ подмены на Premium-эмодзи (emoji: false) — их оформление не трогаем.
    const msg = await sendSignal(block.html, { chatId, emoji: false });
    await tgApi("pinChatMessage", { chat_id: chatId, message_id: msg.message_id, disable_notification: true });
    doc.posted[block.key] = msg.message_id;
    console.log(`[pin] ${block.key}: отправлено и закреплено (msg ${msg.message_id})`);
  } catch (e) {
    console.log(`[pin] ${block.key}: ${e.message}`);
  }
}

doc.updatedAt = new Date().toISOString();
writeFileSync(file, JSON.stringify(doc, null, 2) + "\n", "utf8");
try {
  const pushed = await commitFile("data/pinned.json", readFileSync(file, "utf8"), "chore(pin): отметить закреплённые сообщения [skip ci]");
  console.log(pushed ? "data/pinned.json закоммичен через API" : "data/pinned.json без изменений");
} catch (e) {
  console.log("коммит data/pinned.json не удался:", e.message);
}
