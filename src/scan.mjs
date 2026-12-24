#!/usr/bin/env node
/**
 * Один цикл сканирования (для cron / GitHub Actions).
 *   node src/scan.mjs             — боевой запуск (публикует в Telegram)
 *   node src/scan.mjs --dry-run   — только показать сообщения в логе
 */
import { runScan } from "./pipeline.mjs";

const dryRun = process.argv.includes("--dry-run") || /^(1|true|yes)$/i.test(String(process.env.DRY_RUN || ""));

try {
  const report = await runScan({ dryRun });
  console.log("\n=== SUMMARY ===");
  console.log(
    JSON.stringify(
      { ...report, published: report.published.map((p) => ({ mint: p.mint, symbol: p.symbol, msgId: p.msgId ?? null, dryRun: Boolean(p.dryRun) })) },
      null,
      2
    )
  );
  process.exit(0);
} catch (e) {
  console.error("[fatal]", e?.stack || e?.message || e);
  process.exit(1);
}
