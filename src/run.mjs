#!/usr/bin/env node
/**
 * Режим 24/7: каждые SCAN_INTERVAL_MIN минут запускает полный цикл,
 * параллельно поднимает /health (для пинга/мониторинга).
 *
 * Использование:
 *   • обычный хост/VPS: node src/run.mjs  (работает бесконечно);
 *   • GitHub Actions: MAX_RUNTIME_MIN=345 LOOP_COMMIT_STATE=1 node src/run.mjs —
 *     работает ~5ч45м (пока не сработает следующий cron) и выходит;
 *     после каждого цикла коммитит state/, чтобы прогресс не терялся.
 */
import http from "node:http";
import { ENV } from "./config.mjs";
import { runScan } from "./pipeline.mjs";
import { commitState } from "./statecommit.mjs";

let last = null;
let busy = false;

const server = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true, busy, last }));
});
server.listen(ENV.port, () => console.log(`[run] health-check на :${ENV.port}, интервал ${ENV.scanIntervalMin} мин`));

// commitState() живёт в ./statecommit.mjs: в Actions — через REST API (без git-конфликтов),
// локально — git-фолбэк с явным user.* и логом ошибок.

async function cycle() {
  if (busy) return;
  busy = true;
  try {
    last = await runScan({});
    last = { at: last.at, dryRun: last.dryRun, due: last.due, deep: last.deep, published: last.published.length };
    console.log(`[cycle] готово: published=${last.published}`);
    if (ENV.loopCommitState) await commitState({ log: console.log });
  } catch (e) {
    console.error("[cycle] ошибка:", e?.message || e);
  } finally {
    busy = false;
  }
}

if (ENV.maxRuntimeMin > 0) {
  console.log(`[run] ограничение времени: ${ENV.maxRuntimeMin} мин`);
  setTimeout(() => {
    console.log(`[run] время вышло (${ENV.maxRuntimeMin} мин) — выходим`);
    process.exit(0);
  }, ENV.maxRuntimeMin * 60_000);
}

await cycle();
setInterval(cycle, ENV.scanIntervalMin * 60_000);
