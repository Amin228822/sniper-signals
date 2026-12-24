import test from "node:test";
import assert from "node:assert/strict";
import { applyCustomEmoji, stripCustomEmoji, normEmoji } from "../src/lib/emoji.mjs";

test("applyCustomEmoji: оборачивает эмодзи из карты, повторная обёртка не дублирует тег", () => {
  const map = { "🚨": "111111111111", "💎": "222222222222" };
  const html = "🚨 <b>$X</b> 💎 сигнал";
  const once = applyCustomEmoji(html, map);
  assert.equal(
    once,
    `<tg-emoji emoji-id="111111111111">🚨</tg-emoji> <b>$X</b> <tg-emoji emoji-id="222222222222">💎</tg-emoji> сигнал`
  );
  assert.equal(applyCustomEmoji(once, map), once, "идемпотентно");
});

test("applyCustomEmoji: пустая карта или нечисловой id → текст не меняется", () => {
  const html = "🚨 текст";
  assert.equal(applyCustomEmoji(html, {}), html);
  assert.equal(applyCustomEmoji(html, { "🚨": "not-an-id" }), html);
});

test("stripCustomEmoji снимает теги (фолбэк, если Telegram не принял разметку)", () => {
  const html = `<tg-emoji emoji-id="111111111111">🚨</tg-emoji> <b>x</b> <tg-emoji emoji-id="222">💎</tg-emoji>`;
  assert.equal(stripCustomEmoji(html), "🚨 <b>x</b> 💎");
  assert.equal(stripCustomEmoji("без тегов"), "без тегов");
});

test("normEmoji: variation selector убирается", () => {
  assert.equal(normEmoji("⚠️"), "⚠");
  assert.equal(normEmoji("🚨"), "🚨");
});
