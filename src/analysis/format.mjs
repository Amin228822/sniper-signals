/**
 * Рендер сообщения канала (Telegram HTML).
 * Формат — по макету пользователя: рынок, холдеры, активность, ИИ-анализ.
 * Добавлено по ТЗ: Social-Onchain Sync, объяснимый AI Risk Score с причинами,
 * Discover ✓ (Axiom) и 👁 наблюдатели.
 */
import { LINKS } from "../config.mjs";
import { round } from "../lib/http.mjs";

export function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function fmtUsd(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return "n/a";
  if (n >= 1e9) return `$${round(n / 1e9, 2)}B`;
  if (n >= 1e6) return `$${round(n / 1e6, 2)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}k`;
  return `$${Math.round(n)}`;
}

export function fmtAge(min) {
  const n = Number(min);
  if (!Number.isFinite(n) || n < 0) return "n/a";
  if (n < 60) return `${Math.round(n)}м`;
  if (n < 24 * 60) return `${round(n / 60, 1)}ч`;
  return `${round(n / 1440, 1)}д`;
}

export function fmtPct(v) {
  const n = Number(v);
  if (v == null || !Number.isFinite(n)) return "n/a";
  return `${round(n, 1)}%`;
}

export function plural(n, one, few, many) {
  const abs = Math.abs(Math.round(Number(n) || 0)) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

/**
 * @param {object} f факты
 * @param {object} risk результат riskScore()
 * @param {{aiText?:string|null, now?:number}} [opts]
 */
export function formatSignal(f, risk, { aiText = null, now = Date.now() } = {}) {
  const lines = [];
  const sym = esc(String(f.symbol || "?").replace(/^\$/, ""));
  let head = `<b>ALERT: $${sym} (SOL)</b>`;
  if (f.discover) head += " · Discover ✓";
  lines.push(head);
  if (f.watchers != null) lines.push(`👁 ${f.watchers} наблюдают`);
  lines.push("");

  lines.push(`MC: ${fmtUsd(f.mcUsd)} | Liq: ${fmtUsd(f.liqUsd)} (Liq/MC ${fmtPct(f.liqMcPct)}) | возраст: ${fmtAge(f.ageMin)}`);
  lines.push(`Холдеры: ${f.holders != null ? Math.round(f.holders) : "n/a"} | Топ-10 (Adjusted): ${fmtPct(f.top10AdjustedPct)}`);

  const act = [];
  if (f.whales != null) act.push(`${f.whales} ${plural(f.whales, "кит", "кита", "китов")}`);
  if (f.kols != null) act.push(`${f.kols} ${plural(f.kols, "инфлюенсер", "инфлюенсера", "инфлюенсеров")}`);
  let activity = `Активность: ${act.length ? act.join(" · ") : "n/a"} зашли`;
  if (f.organicPct != null) activity += ` | Organic ${Math.round(f.organicPct)}%`;
  lines.push(activity);

  if (f.sync) {
    let tail = "";
    if (f.sync === "LOW") tail = " ⚠️ соцсети шумят, денег в ончейне нет";
    else if (f.sync === "HIGH") tail = " — всё честно";
    lines.push(`🔗 Sync: Social ${f.socialHeat ?? "n/a"} | On-chain ${f.onChainFlow ?? "n/a"} → <b>${esc(f.sync)}</b>${tail}`);
  }

  lines.push("");
  lines.push("🤖 ИИ-анализ:");
  lines.push(`• AI Risk Score: <b>${risk.score}/100</b> (${esc(risk.level)})`);
  if (risk.reasons?.length) {
    lines.push(`• Причины: ${risk.reasons.map((r) => `${esc(r.label)}: ${esc(r.detail)} (+${r.points})`).join(" · ")}`);
  }
  lines.push(`• Риск рагпула: ${risk.rugPct}% (${esc(risk.rugLevel)})`);
  const bundle = f.bundleWallets != null
    ? `${f.bundleWallets} ${plural(f.bundleWallets, "кошелёк", "кошелька", "кошельков")}${f.bundlePct != null ? ` (${round(f.bundlePct, 1)}% supply)` : ""}`
    : "n/a";
  lines.push(`• Bundle/Cluster: ${bundle}`);
  lines.push(`• Organic volume: ${f.organicPct != null ? `${Math.round(f.organicPct)}%` : "n/a"}`);
  lines.push(`• Вердикт: <b>${esc(risk.verdict)}</b>`);
  if (aiText) lines.push(`• 💬 Итог ИИ: ${esc(aiText)}`);

  lines.push("");
  lines.push(`<code>${esc(f.mint)}</code>`);
  lines.push(
    `🔗 <a href="${LINKS.axiom(f.mint)}">Axiom</a> · <a href="${LINKS.pumpfun(f.mint)}">pump.fun</a> · <a href="${LINKS.dexscreener(f.mint)}">DexScreener</a> · <a href="${LINKS.rugcheck(f.mint)}">RugCheck</a>`
  );
  const src = Array.isArray(f.sources) && f.sources.length ? f.sources.join(" · ") : "—";
  const time = new Date(now).toISOString().slice(11, 16) + " UTC";
  lines.push(`Данные: ${esc(src)} · ${time}`);
  return lines.join("\n");
}
