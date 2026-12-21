/**
 * Рендер сообщения канала (Telegram HTML).
 * Формат — по макету пользователя: рынок, холдеры, активность, ИИ-анализ.
 * Добавлено по ТЗ: Social-Onchain Sync, объяснимый AI Risk Score с причинами,
 * Discover ✓ (Axiom) и 👁 наблюдатели.
 *
 * Сообщение разбито на блоки (шапка → рынок → холдеры → активность → ИИ-анализ →
 * ссылки), каждая метрика — отдельной строкой «• …»: так оно читается с телефона.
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

/** Стадия токена: bonding curve (не мигрировал) или PumpSwap (мигрировал). */
export function fmtStage(migrated) {
  return migrated ? "🔵 PumpSwap — уже мигрировал" : "🟢 Bonding curve — ещё не мигрировал";
}

/** PNL в процентах со знаком: +53% / -12%. */
export function fmtPnl(v) {
  const n = Number(v);
  if (v == null || !Number.isFinite(n)) return "n/a";
  const r = round(n, 1);
  return `${r > 0 ? "+" : ""}${r}%`;
}

/** Длительность из минут: 42м / 3ч 10м / 1д 4ч. */
export function fmtDurMin(min) {
  const m = Math.max(0, Math.round(Number(min) || 0));
  if (m < 60) return `${m}м`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h < 24) return rest ? `${h}ч ${rest}м` : `${h}ч`;
  return `${Math.floor(h / 24)}д ${h % 24}ч`;
}

const stageShort = (migrated) => (migrated ? "🔵 PumpSwap" : "🟢 Bonding curve");

function numOrNull(v) {
  const n = Number(v);
  return v == null || !Number.isFinite(n) ? null : n;
}

/**
 * @param {object} f факты
 * @param {object} risk результат riskScore()
 * @param {{aiText?:string|null, now?:number}} [opts]
 */
export function formatSignal(f, risk, { aiText = null, now = Date.now() } = {}) {
  const lines = [];
  const sym = esc(String(f.symbol || "?").replace(/^\$/, ""));

  // 1) Шапка: символ + стадия (кривая / после миграции)
  let head = `🚨 <b>$${sym}</b> · Solana`;
  if (f.discover) head += " · Discover ✓";
  lines.push(head);
  lines.push(fmtStage(f.migrated));
  if (f.strong) {
    const why = Array.isArray(f.strongReasons) && f.strongReasons.length ? ` — ${esc(f.strongReasons.join(" · "))}` : "";
    lines.push(`💎 <b>СИЛЬНЫЙ СИГНАЛ</b>${why}`);
  }
  lines.push("");

  // 2) Рынок
  lines.push("📊 <b>Рынок</b>");
  lines.push(`• MC: <b>${fmtUsd(f.mcUsd)}</b>`);
  lines.push(`• Ликвидность: ${fmtUsd(f.liqUsd)} · ${fmtPct(f.liqMcPct)} от MC`);
  const vol5 = numOrNull(f.vol?.m5);
  const buys5 = numOrNull(f.txns?.buys5);
  const sells5 = numOrNull(f.txns?.sells5);
  const trade = [];
  if (vol5 != null && vol5 > 0) trade.push(`объём 5м: ${fmtUsd(vol5)}`);
  if (buys5 != null && sells5 != null) trade.push(`сделки 5м: ${Math.round(buys5)}🟢 / ${Math.round(sells5)}🔴`);
  if (trade.length) lines.push(`• ${trade.join(" · ")}`);
  lines.push(`• Возраст: ${fmtAge(f.ageMin)}`);
  lines.push("");

  // 3) Холдеры
  lines.push("👥 <b>Холдеры</b>");
  lines.push(`• Всего: ${f.holders != null ? Math.round(f.holders) : "n/a"}`);
  lines.push(`• Топ-10 (Adjusted): ${fmtPct(f.top10AdjustedPct)}`);
  const bundle = f.bundleWallets != null
    ? `${f.bundleWallets} ${plural(f.bundleWallets, "кошелёк", "кошелька", "кошельков")}${f.bundlePct != null ? ` (${round(f.bundlePct, 1)}% supply)` : ""}`
    : "n/a";
  lines.push(`• Bundle/Cluster: ${bundle}`);
  lines.push("");

  // 4) Активность
  lines.push("🐋 <b>Активность</b>");
  lines.push(`• Киты: ${f.whales != null ? f.whales : "n/a"} · инфлюенсеры: ${f.kols != null ? f.kols : "n/a"}`);
  if (f.earlyHolders != null) lines.push(`• Смарт-кошельки (рано купили и держат): ${f.earlyHolders}`);
  lines.push(`• Organic volume: ${f.organicPct != null ? `${Math.round(f.organicPct)}%` : "n/a"}`);
  const trader = [];
  if (f.wallets != null) trader.push(`кошельков ${f.wallets}`);
  if (f.tradesPerWallet != null) trader.push(`сделок/кошелёк ${f.tradesPerWallet}`);
  if (f.topWalletSharePct != null) trader.push(`топ-кошелёк ${fmtPct(f.topWalletSharePct)} объёма`);
  if (trader.length) lines.push(`• ${trader.join(" · ")}`);
  if (f.freshWalletsPct != null) {
    lines.push(`• 🆕 Fresh wallets: ${f.freshWalletsPct}%${f.freshWalletsPct > 30 ? " ⚠️" : ""}`);
  }
  if (f.sync) {
    let tail = "";
    if (f.sync === "LOW") tail = " ⚠️ соцсети шумят, денег в ончейне нет";
    else if (f.sync === "HIGH") tail = " — всё честно";
    lines.push(`• Sync: Social ${f.socialHeat ?? "n/a"} · On-chain ${f.onChainFlow ?? "n/a"} → <b>${esc(f.sync)}</b>${tail}`);
  }
  if (f.watchers != null) lines.push(`• 👁 Наблюдают за 5 мин: ${f.watchers}`);
  lines.push("");

  // 5) ИИ-анализ — цитатой, чтобы блок визуально отличался от цифр
  lines.push("🤖 <b>ИИ-анализ</b>");
  const ai = [];
  ai.push(`AI Risk Score: <b>${risk.score}/100</b> · ${esc(risk.levelRu || risk.level)}`);
  ai.push(`Риск рагпула: ${risk.rugPct}% · ${esc(risk.rugLevel)}`);
  if (risk.reasons?.length) {
    ai.push("Причины:");
    for (const r of risk.reasons) ai.push(`• ${esc(r.label)} — ${esc(r.detail)} (+${r.points})`);
  }
  ai.push(`Вердикт: <b>${esc(risk.verdict)}</b>`);
  lines.push(`<blockquote>${ai.join("\n")}</blockquote>`);
  if (aiText) lines.push(`💬 Итог ИИ: ${esc(aiText)}`);
  lines.push("");

  // 6) Ссылки и служебная строка
  lines.push(
    `🔗 <a href="${LINKS.axiom(f.mint)}">Axiom</a> · <a href="${LINKS.pumpfun(f.mint)}">pump.fun</a> · <a href="${LINKS.dexscreener(f.mint)}">DexScreener</a> · <a href="${LINKS.rugcheck(f.mint)}">RugCheck</a>`
  );
  lines.push(`<code>${esc(f.mint)}</code>`);
  const src = Array.isArray(f.sources) && f.sources.length ? f.sources.join(" · ") : "—";
  const time = new Date(now).toISOString().slice(11, 16) + " UTC";
  lines.push(`<i>Данные: ${esc(src)} · ${time}</i>`);
  return lines.join("\n");
}

/* ------------------------------------------------------------------ *
 * Живая карточка (обновляется каждый цикл), результат (макс. PNL),
 * «срочный» пост про нарратив и итоги дня UTC.
 * Записи rec — из state.signals (см. src/tracker.mjs).
 * ------------------------------------------------------------------ */

function recSym(rec) {
  return esc(String(rec?.symbol || "?").replace(/^\$/, ""));
}

function metaLine(rec) {
  const m = rec.meta || {};
  const parts = [];
  if (m.holders != null) parts.push(`холдеры ${Math.round(m.holders)}`);
  if (m.top10AdjustedPct != null) parts.push(`топ-10 ${fmtPct(m.top10AdjustedPct)}`);
  if (m.organicPct != null) parts.push(`organic ${Math.round(m.organicPct)}%`);
  if (m.smartWallets != null) parts.push(`смарт-кошельки ${m.smartWallets}`);
  if (m.freshWalletsPct != null) parts.push(`fresh ${m.freshWalletsPct}%`);
  if (m.riskScore != null) parts.push(`AI Risk ${m.riskScore}/100`);
  return parts.length ? parts.join(" · ") : null;
}

/** Живая карточка активного сигнала: вход по MC, текущий MC, PNL и максимум. */
export function formatLiveCard(rec, { now = Date.now() } = {}) {
  const lines = [];
  const head = rec.kind === "narrative" ? "⚡️" : "🚨";
  lines.push(`${head} <b>$${recSym(rec)}</b> · Solana · ${stageShort(rec.migrated)}`);
  if (rec.kind === "narrative" && rec.keyword) lines.push(`🔥 Срочный пост: нарратив «${esc(rec.keyword)}»`);
  lines.push("<i>живая карточка — обновляется каждый цикл</i>");
  lines.push("");
  lines.push(`💰 Вход: MC ${fmtUsd(rec.entryMc)} → сейчас: MC ${fmtUsd(rec.lastMc ?? rec.peakMc)}`);
  lines.push(`📈 PNL сейчас: <b>${fmtPnl(rec.lastPnlPct)}</b> · максимум: <b>${fmtPnl(rec.maxPnlPct)}</b> (MC ${fmtUsd(rec.peakMc)})`);
  lines.push(`⏱ С момента сигнала: ${fmtDurMin((now - Number(rec.at || now)) / 60_000)}`);
  const meta = metaLine(rec);
  if (meta) {
    lines.push("");
    lines.push(`👥 ${esc(meta)}`);
  }
  lines.push("");
  lines.push(`🔗 <a href="${LINKS.axiom(rec.mint)}">Axiom</a> · <a href="${LINKS.pumpfun(rec.mint)}">pump.fun</a> · <a href="${LINKS.dexscreener(rec.mint)}">DexScreener</a>`);
  lines.push(`<code>${esc(rec.mint)}</code>`);
  return lines.join("\n");
}

/** Итог закрытого сигнала: название токена и максимальный PNL, если войти по MC из сигнала. */
export function formatResultCard(rec, { now = Date.now() } = {}) {
  const lines = [];
  const win = Boolean(rec.win);
  const closedAt = Number(rec.closedAt ?? now);
  const at = Number(rec.at || now);
  lines.push(`${win ? "✅" : "🔻"} <b>ИТОГ: $${recSym(rec)}</b> · макс. PNL <b>${fmtPnl(rec.maxPnlPct)}</b>`);
  if (rec.kind === "narrative" && rec.keyword) lines.push(`🔥 Нарратив: «${esc(rec.keyword)}»`);
  lines.push("");
  lines.push(`• Вход по сигналу: MC ${fmtUsd(rec.entryMc)}`);
  lines.push(`• Максимум после входа: MC ${fmtUsd(rec.peakMc)} → <b>${fmtPnl(rec.maxPnlPct)}</b>`);
  lines.push(`• В сделке: ${fmtDurMin((closedAt - at) / 60_000)}`);
  const thr = rec.winPnlPct != null ? ` (порог +${rec.winPnlPct}%)` : "";
  lines.push(`• Итог: ${win ? "🟢 зачёт" : "🔴 не дотянула"}${thr}`);
  const meta = metaLine(rec);
  if (meta) {
    lines.push("");
    lines.push(`👥 ${esc(meta)}`);
  }
  lines.push("");
  lines.push(`<code>${esc(rec.mint)}</code> · 🔗 <a href="${LINKS.dexscreener(rec.mint)}">DexScreener</a> · <a href="${LINKS.axiom(rec.mint)}">Axiom</a>`);
  return lines.join("\n");
}

/** Срочный пост «TWITTER NARRATIVE» (отдельный от обычного сигнала). */
export function formatNarrative(rec, { count = 0 } = {}) {
  const lines = [];
  const m = rec.meta || {};
  lines.push(`⚡️ <b>TWITTER NARRATIVE: «${esc(rec.keyword || "?")}»</b>`);
  lines.push(`🔥 Тема разгоняется: ${count || rec.narrativeCount || "несколько"} токенов с этим словом в трендах/бустах`);
  lines.push("");
  lines.push(`🚀 <b>$${recSym(rec)}</b> · MC <b>${fmtUsd(rec.entryMc)}</b> · ${stageShort(rec.migrated)}`);
  lines.push(`👁 Наблюдают за 5 мин: ${m.watchers ?? "n/a"} · киты: ${m.whales ?? "n/a"} · инфлюенсеры: ${m.kols ?? "n/a"}`);
  lines.push(`🧠 Смарт-кошельки: ${m.smartWallets ?? "n/a"} · organic: ${m.organicPct != null ? `${Math.round(m.organicPct)}%` : "n/a"} · fresh: ${m.freshWalletsPct != null ? `${m.freshWalletsPct}%` : "n/a"}`);
  lines.push(`🤖 AI Risk: ${m.riskScore ?? "n/a"}/100 · ${esc(m.verdict || "")}`);
  lines.push("");
  lines.push(`<i>Срочный пост по нарративу — тоже идёт в итоги дня</i>`);
  lines.push(`🔗 <a href="${LINKS.axiom(rec.mint)}">Axiom</a> · <a href="${LINKS.pumpfun(rec.mint)}">pump.fun</a> · <a href="${LINKS.dexscreener(rec.mint)}">DexScreener</a>`);
  lines.push(`<code>${esc(rec.mint)}</code>`);
  return lines.join("\n");
}

/** Итоги дня UTC: сколько сигналов, плюсов/минусов, винрейт, суммарный макс. PNL. */
export function formatDaySummary(stats, { now = Date.now() } = {}) {
  const lines = [];
  lines.push(`📊 <b>ИТОГИ ДНЯ · ${esc(stats.date)} (UTC)</b>`);
  lines.push("");
  lines.push(`Сигналов: <b>${stats.total}</b>`);
  lines.push(`🟢 в плюсе: ${stats.wins} · 🔴 в минусе: ${stats.losses}`);
  lines.push(`🎯 Винрейт: <b>${stats.winrate}%</b> (зачёт от +${stats.winPnlPct}%)`);
  lines.push(`📈 Суммарный макс. PNL: <b>${fmtPnl(stats.pnlSum)}</b> · средний: ${fmtPnl(stats.avgPnl)}`);
  if (stats.best) lines.push(`🏆 Лучший: $${esc(stats.best.symbol || "?")} ${fmtPnl(stats.best.maxPnlPct)}`);
  if (stats.worst) lines.push(`💀 Худший: $${esc(stats.worst.symbol || "?")} ${fmtPnl(stats.worst.maxPnlPct)}`);
  if (stats.narrativeCount) lines.push(`⚡️ Из них срочных (narrative): ${stats.narrativeCount}`);
  lines.push("");
  lines.push(`<i>День закрыт по UTC, сканирование продолжается без остановки · ${new Date(now).toISOString().slice(11, 16)} UTC</i>`);
  return lines.join("\n");
}
