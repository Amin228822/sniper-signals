#!/usr/bin/env node
/**
 * Кошельки инфлюенсеров/KOL лежат в data/kol.json — бот считает только тех,
 * кто РЕАЛЬНО купил токен за последние 60 минут (см. computeWhales).
 *
 * Пока список пуст — бот не требует «инфлюенсеров» (считает только смарт-кошельки:
 * ранние крупные покупатели, которые держат). Как только добавишь хотя бы один адрес,
 * включается фильтр `filters.minKols` (по умолчанию ≥ 1 покупка от KOL).
 *
 * Использование:
 *   node tools/add-kol.mjs <адрес> ["ник"]
 *   node tools/add-kol.mjs --list
 *   node tools/add-kol.mjs --remove <адрес>
 * После изменения закоммить/синхронизируй репозиторий — бот подхватит список.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, "data", "kol.json");
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function load() {
  try {
    const j = JSON.parse(readFileSync(FILE, "utf8"));
    const list = Array.isArray(j) ? j : Array.isArray(j?.wallets) ? j.wallets : [];
    const doc = Array.isArray(j) ? { wallets: list } : j;
    return { doc, list };
  } catch {
    return { doc: { wallets: [] }, list: [] };
  }
}

function save(doc, list) {
  const out = { ...doc, wallets: list };
  writeFileSync(FILE, JSON.stringify(out, null, 2) + "\n", "utf8");
}

const addrOf = (it) => (typeof it === "string" ? it : it?.address || it?.wallet || "");
const [cmd, arg, name] = process.argv.slice(2);
const { doc, list } = load();

if (!cmd || cmd === "--list") {
  if (!list.length) console.log("data/kol.json: список пуст (инфлюенсеры пока не учитываются)");
  else console.log(list.map((it) => `${addrOf(it)}${it?.name ? ` — ${it.name}` : ""}`).join("\n"));
  process.exit(0);
}

if (cmd === "--remove") {
  const next = list.filter((it) => addrOf(it) !== arg);
  save(doc, next);
  console.log(`удалено: ${list.length - next.length}, осталось: ${next.length}`);
  process.exit(0);
}

if (!B58.test(String(cmd))) {
  console.error("Это не похоже на Solana-адрес (base58, 32–44 символа).");
  process.exit(1);
}
if (list.some((it) => addrOf(it) === cmd)) {
  console.log("уже в списке");
  process.exit(0);
}
list.push(name ? { address: cmd, name } : cmd);
save(doc, list);
console.log(`добавлено: ${cmd}${name ? ` (${name})` : ""}; всего в списке: ${list.length}`);
