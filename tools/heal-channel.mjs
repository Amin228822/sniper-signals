#!/usr/bin/env node
/**
 * Разовая чистка канала (режим `heal` workflow / ручной запуск):
 *   • в канале остаётся только ПОСЛЕДНИЙ ИТОГ — все прочие ИТОГи удаляются;
 *   • карточки закрытых сделок (msgId) удаляются, если ещё висят;
 *   • активные карточки не трогаем.
 *
 * Печатает по каждому сообщению ok/ошибку — сразу видно, есть ли у бота право
 * «Delete messages» в канале.
 *
 *   node tools/heal-channel.mjs [--dry]
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { ENV, ROOT } from "../src/config.mjs";
import { deleteMessage } from "../src/telegram.mjs";

const dry = process.argv.includes("--dry");
const file = path.join(ROOT, "state", "state.json");
let state;
try {
  state = JSON.parse(readFileSync(file, "utf8"));
} catch (e) {
  console.error("не смог прочитать state/state.json:", e.message);
  process.exit(1);
}
const signals = Array.isArray(state.signals) ? state.signals : [];
const num = (v) => Number(v) || 0;
const iso = (t) => (t ? new Date(Number(t)).toISOString().slice(5, 16) : "?");

const withRes = signals.filter((s) => s.resultMsgId);
const newest = withRes.slice().sort((a, b) => num(b.closedAt || b.at) - num(a.closedAt || a.at))[0];
console.log(`сигналов: ${signals.length}, с ИТОГом: ${withRes.length}, последний ИТОГ: ${newest ? `${newest.resultMsgId} ($${newest.symbol}, ${iso(newest.closedAt)})` : "нет"}`);

let okDel = 0;
let errDel = 0;
const errors = new Map();
async function tryDel(id, label) {
  if (!id) return;
  if (dry) {
    console.log(`  [dry] удалил бы ${label} #${id}`);
    return;
  }
  try {
    await deleteMessage(ENV.telegramChatId, id);
    okDel += 1;
    console.log(`  ok  удалено ${label} #${id}`);
  } catch (e) {
    const msg = String(e.description || e.message || e).slice(0, 160);
    if (/message to delete not found|not found/i.test(msg)) {
      console.log(`  --  уже нет ${label} #${id} (${msg})`);
      return;
    }
    errDel += 1;
    errors.set(msg, (errors.get(msg) || 0) + 1);
    console.log(`  FAIL ${label} #${id}: ${msg}`);
  }
}

// 1) все ИТОГи, кроме последнего (свежие — сверху; старые Telegram всё равно не даст удалить)
const LIMIT = 40;
const byTime = withRes.slice().sort((a, b) => num(b.closedAt || b.at) - num(a.closedAt || a.at)).slice(0, LIMIT);
for (const s of byTime) {
  if (newest && s.resultMsgId === newest.resultMsgId) continue;
  await tryDel(s.resultMsgId, `ИТОГ $${s.symbol}`);
}
// 2) карточки закрытых сделок (должны быть удалены при закрытии)
const cards = signals
  .filter((s) => s.status !== "active" && s.msgId && !(newest && s.msgId === newest.resultMsgId))
  .sort((a, b) => num(b.closedAt || b.at) - num(a.closedAt || a.at))
  .slice(0, LIMIT);
for (const s of cards) {
  await tryDel(s.msgId, `карточка $${s.symbol}`);
}
console.log(`\nитог: удалено ${okDel}, ошибок ${errDel}`);
if (errors.size) {
  console.log("ошибки:");
  for (const [m, n] of errors) console.log(`  ×${n} ${m}`);
  console.log("если это про права — включи боту в канале право «Delete messages».");
}
