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
import { runScan, runTrackOnly } from "./pipeline.mjs";
import { commitState } from "./statecommit.mjs";

let last = null;
let busy = false;
let trackBusy = false;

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

/**
 * «Быстрый тик»: только трекер (живые карточки, ИИ-выход, стоп-лосс/трейлинг).
 * Каждые TRACK_INTERVAL_MIN минут (3,5 по умолчанию) — чтобы карточка в канале обновлялась
 * каждые 3–4 минуты, а полный скан фидов оставался раз в SCAN_INTERVAL_MIN (10 мин).
 */
async function trackTick() {
  if (busy || trackBusy) return;
  trackBusy = true;
  try {
    const tr = await runTrackOnly({});
    if (tr.edited || tr.closed || tr.deleted || tr.summary) {
      console.log(`[tick] edited=${tr.edited} closed=${tr.closed} deleted=${tr.deleted}`);
      if (ENV.loopCommitState) await commitState({ log: console.log });
    }
  } catch (e) {
    console.error("[tick] ошибка:", e?.message || e);
  } finally {
    trackBusy = false;
  }
}

if (ENV.maxRuntimeMin > 0) {
  console.log(`[run] ограничение времени: ${ENV.maxRuntimeMin} мин`);
  setTimeout(() => {
    console.log(`[run] время вышло (${ENV.maxRuntimeMin} мин) — выходим`);
    process.exit(0);
  }, ENV.maxRuntimeMin * 60_000);
}

console.log(`[run] карточки обновляются каждые ${ENV.trackIntervalMin} мин, полный скан — каждые ${ENV.scanIntervalMin} мин`);
await cycle();
setInterval(cycle, ENV.scanIntervalMin * 60_000);
setInterval(trackTick, ENV.trackIntervalMin * 60_000);
