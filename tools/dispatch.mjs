#!/usr/bin/env node
/**
 * «Будильник» для бота: запускает цикл в GitHub Actions (workflow_dispatch).
 *
 * Зачем: бесплатный cron GitHub иногда задерживает запуск на 5–20 минут.
 * Этот скрипт можно поставить в Планировщик задач Windows (каждые 10 минут) —
 * он лишь просит GitHub запустить тот же workflow, ничего не публикует сам.
 * Токен GitHub берётся из хранилища учётных данных Windows (git credential fill)
 * и нигде не сохраняется.
 *
 * Запуск вручную:  node tools/dispatch.mjs [scan|dry|diagnose]
 * Поставить в Планировщик (один раз, из PowerShell):
 *   schtasks /Create /SC MINUTE /MO 10 /TN "sniper-signals-dispatch" ^
 *     /TR "\"C:\Program Files\nodejs\node.exe\" \"<путь>\sniper-signals\tools\dispatch.mjs\" scan" /F
 * Убрать:  schtasks /Delete /TN "sniper-signals-dispatch" /F
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OWNER = "Amin228822";
const REPO = "sniper-signals";
const mode = ["scan", "dry", "diagnose", "loop"].includes(process.argv[2]) ? process.argv[2] : "loop";

function token() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  const out = execFileSync("git", ["credential", "fill"], {
    input: "protocol=https\nhost=github.com\n\n",
    encoding: "utf8",
  });
  const m = out.match(/^password=(.+)$/m);
  if (!m) throw new Error("нет токена GitHub (git credential fill)");
  return m[1].trim();
}

const res = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/scan.yml/dispatches`, {
  method: "POST",
  headers: {
    authorization: `Bearer ${token()}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "content-type": "application/json",
    "user-agent": "sniper-signals-dispatch",
  },
  body: JSON.stringify({ ref: "main", inputs: { mode } }),
  signal: AbortSignal.timeout(30000),
});

if (res.status !== 204) {
  console.error(`[dispatch] ошибка ${res.status}: ${(await res.text()).slice(0, 200)}`);
  process.exit(1);
}
console.log(`[dispatch] ${new Date().toISOString()} запущено mode=${mode}`);
