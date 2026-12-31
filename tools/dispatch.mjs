#!/usr/bin/env node
/**
 * «Будильник» для бота: запускает цикл в GitHub Actions (workflow_dispatch).
 *
 * Зачем: бесплатный cron GitHub иногда задерживает запуск на 5–20 минут.
 * Скрипт можно поставить в Планировщик задач Windows — он лишь просит GitHub
 * запустить тот же workflow, ничего не публикует сам. Если workflow уже идёт
 * (loop-режим работает ~6 часов) или стоит в очереди — новый запуск НЕ создаётся.
 * Токен GitHub берётся из хранилища учётных данных Windows (git credential fill)
 * и нигде не сохраняется.
 *
 * Запуск вручную:  node tools/dispatch.mjs [scan|dry|diagnose|loop|emoji|pin|heal|support]
 *   support — отдельный workflow support-bot.yml (бот поддержки, тот же приём: один run за раз).
 * Поставить в Планировщик БЕЗ окна консоли (один раз, из PowerShell):
 *   schtasks /Create /F /SC MINUTE /MO 10 /TN "sniper-signals-dispatch" ^
 *     /TR "wscript.exe //B //Nologo \"<путь>\sniper-signals\tools\dispatch-hidden.vbs\""
 * Убрать:  schtasks /Delete /TN "sniper-signals-dispatch" /F
 */
import { execFileSync } from "node:child_process";

const OWNER = "Amin228822";
const REPO = "sniper-signals";
const MODES = ["scan", "dry", "diagnose", "loop", "emoji", "pin", "heal", "support"];
const want = MODES.includes(process.argv[2]) ? process.argv[2] : "loop";
const isSupport = want === "support";
const workflow = isSupport ? "support-bot.yml" : "scan.yml";
const mode = want;
const BUSY = new Set(["in_progress", "queued", "waiting", "requested", "pending"]);
const wfUrl = (suffix) => `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/${workflow}/${suffix}`;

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

const headers = {
  authorization: `Bearer ${token()}`,
  accept: "application/vnd.github+json",
  "x-github-api-version": "2022-11-28",
  "user-agent": "sniper-signals-dispatch",
};

// 1) Не плодим запуски: если workflow уже выполняется или ждёт в очереди — выходим.
try {
  const runsRes = await fetch(wfUrl("runs?per_page=15"), {
    headers,
    signal: AbortSignal.timeout(30000),
  });
  if (runsRes.ok) {
    const j = await runsRes.json();
    const busy = (j.workflow_runs || []).find((r) => BUSY.has(r.status));
    if (busy) {
      console.log(`[dispatch] уже идёт run #${busy.run_number} (${busy.status}) — пропускаю`);
      process.exit(0);
    }
  }
} catch (e) {
  console.error(`[dispatch] не смог проверить активные запуски: ${e.message}`);
}

// 2) Запуск
const res = await fetch(wfUrl("dispatches"), {
  method: "POST",
  headers: { ...headers, "content-type": "application/json" },
  body: JSON.stringify(isSupport ? { ref: "main" } : { ref: "main", inputs: { mode } }),
  signal: AbortSignal.timeout(30000),
});

if (res.status !== 204) {
  console.error(`[dispatch] ошибка ${res.status}: ${(await res.text()).slice(0, 200)}`);
  process.exit(1);
}
console.log(`[dispatch] ${new Date().toISOString()} запущено mode=${mode}`);
