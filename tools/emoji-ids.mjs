#!/usr/bin/env node
/**
 * Собрать custom_emoji_id (Telegram Premium) из паков и записать data/emoji.json.
 *
 *   node tools/emoji-ids.mjs [set1,set2,...]
 *
 * Имена паков берутся из ссылок t.me/addemoji/<name>. По умолчанию — паки,
 * выбранные пользователем (alegquin60, BloodyFontEmoji, vector_icons_by_fStikBot,
 * AnimatedActions, NewsEmoji, PhanesEmojiPack). Токен: TELEGRAM_BOT_TOKEN (env) или .env.
 * В Actions дополнительно коммитит data/emoji.json через REST API (GH_TOKEN).
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../src/config.mjs";
import { normEmoji } from "../src/lib/emoji.mjs";

const DEFAULT_SETS = ["alegquin60", "BloodyFontEmoji", "vector_icons_by_fStikBot", "AnimatedActions", "NewsEmoji", "PhanesEmojiPack"];
/** Приоритет паков для «иконочных» эмодзи (кто первый — тот и рисует иконку). */
const PRIORITY = { vector_icons_by_fStikBot: 3, AnimatedActions: 3, NewsEmoji: 2, PhanesEmojiPack: 2 };

function loadToken() {
  if (process.env.TELEGRAM_BOT_TOKEN) return process.env.TELEGRAM_BOT_TOKEN.trim();
  try {
    const raw = readFileSync(path.join(ROOT, ".env"), "utf8");
    const m = raw.match(/^TELEGRAM_BOT_TOKEN=(.+)$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, "");
  } catch {
    /* нет .env */
  }
  return "";
}

/** Эмодзи, которые реально встречаются в сообщениях (из src/analysis/format.mjs). */
function usedEmojis() {
  const src = readFileSync(path.join(ROOT, "src", "analysis", "format.mjs"), "utf8");
  const set = new Set();
  for (const ch of src.match(/\p{Extended_Pictographic}/gu) || []) set.add(ch);
  return [...set];
}

async function tg(token, method, params = {}) {
  const q = new URLSearchParams(params).toString();
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}?${q}`, { signal: AbortSignal.timeout(20_000) });
  const j = await res.json().catch(() => null);
  if (!j || !j.ok) throw new Error(`${method}: ${(j && j.description) || res.status}`);
  return j.result;
}

async function commitFile(gh, repo, rel, content, message) {
  const req = async (method, p, body) => {
    const res = await fetch(`https://api.github.com${p}`, {
      method,
      headers: {
        authorization: `Bearer ${gh}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
        "user-agent": "emoji-ids",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const t = await res.text();
    if (!res.ok) throw new Error(`${method} ${p} -> ${res.status} ${t.slice(0, 150)}`);
    return t ? JSON.parse(t) : null;
  };
  const cur = await req("GET", `/repos/${repo}/contents/${rel}?ref=main`).catch(() => null);
  const b64 = Buffer.from(content, "utf8").toString("base64");
  if (cur && String(cur.content || "").replace(/\n/g, "") === b64) return false;
  await req("PUT", `/repos/${repo}/contents/${rel}`, {
    message,
    content: b64,
    sha: cur ? cur.sha : undefined,
    branch: "main",
    committer: { name: "signal-bot", email: "signal-bot@users.noreply.github.com" },
  });
  return true;
}

const token = loadToken();
if (!token) {
  console.error("нет TELEGRAM_BOT_TOKEN (env или .env)");
  process.exit(1);
}
const arg = process.argv.slice(2).join(",").trim();
const sets = (arg || process.env.EMOJI_SET || DEFAULT_SETS.join(","))
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const used = usedEmojis();
const norm = new Map(used.map((e) => [normEmoji(e), e]));
console.log(`эмодзи в сообщениях (${used.length}): ${used.join(" ")}`);

const picked = new Map(); // emoji -> { id, set }
for (const setName of sets) {
  try {
    const st = await tg(token, "getStickerSet", { name: setName });
    let hit = 0;
    for (const s of st.stickers || []) {
      if (!s.custom_emoji_id) continue;
      const key = norm.get(normEmoji(s.emoji));
      if (!key) continue;
      const prev = picked.get(key);
      if (!prev || (PRIORITY[setName] || 1) > (PRIORITY[prev.set] || 1)) {
        picked.set(key, { id: String(s.custom_emoji_id), set: setName });
        hit++;
      }
    }
    console.log(`пак ${setName}: стикеров ${(st.stickers || []).length}, совпало ${hit}`);
  } catch (e) {
    console.log(`пак ${setName}: ${e.message}`);
  }
}

const map = {};
const source = {};
for (const [emoji, v] of picked) {
  map[emoji] = v.id;
  source[emoji] = v.set;
}
const doc = { map, source, sets, updatedAt: new Date().toISOString() };
const rel = "data/emoji.json";
const outPath = path.join(ROOT, rel);
writeFileSync(outPath, JSON.stringify(doc, null, 2) + "\n", "utf8");
console.log(`покрыто ${Object.keys(map).length}/${used.length} эмодзи; записан ${rel}`);

const gh = process.env.GH_TOKEN || "";
const repo = process.env.GITHUB_REPOSITORY || "";
if (gh && repo) {
  try {
    const pushed = await commitFile(gh, repo, rel, readFileSync(outPath, "utf8"), "feat(emoji): карта Telegram Premium эмодзи (data/emoji.json)");
    console.log(pushed ? "data/emoji.json закоммичен через API" : "data/emoji.json без изменений");
  } catch (e) {
    console.log("коммит data/emoji.json не удался:", e.message);
  }
}
