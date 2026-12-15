#!/usr/bin/env node
/**
 * Режим 24/7 для хостинга, который держит процесс живым (Render free web service,
 * VPS, домашний ПК с VPN). Каждые SCAN_INTERVAL_MIN минут запускает цикл,
 * параллельно поднимает /health (для пинга/мониторинга).
 *
 * Для GitHub Actions этот файл не нужен — там запускается src/scan.mjs по cron.
 */
import http from "node:http";
import { ENV } from "./config.mjs";
import { runScan } from "./pipeline.mjs";

let last = null;
let busy = false;

const server = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true, busy, last }));
});
server.listen(ENV.port, () => console.log(`[run] health-check на :${ENV.port}, интервал ${ENV.scanIntervalMin} мин`));

async function cycle() {
  if (busy) return;
  busy = true;
  try {
    last = await runScan({});
    last = { at: last.at, dryRun: last.dryRun, due: last.due, deep: last.deep, published: last.published.length };
    console.log(`[cycle] готово: published=${last.published}`);
  } catch (e) {
    console.error("[cycle] ошибка:", e?.message || e);
  } finally {
    busy = false;
  }
}

await cycle();
setInterval(cycle, ENV.scanIntervalMin * 60_000);
