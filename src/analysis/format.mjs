/**
 * Рендер сообщений канала (Telegram HTML), v3.
 *
 * Формат: шапка → Рынок → Холдеры → Активность → 🤖 ИИ-анализ (цитатой) → ссылки + Контракт (CA).
 * Все цифры — из фактов; неизвестное — «n/a» (ничего не выдумываем).
 * Строка «Вердикт: покупать — да» не печатается: бот публикует только прошедшее фильтры.
 *
 * Эмодзи — только как маркеры блоков/статусов (их подменяет на Telegram Premium иконки
 * модуль lib/emoji.mjs при отправке; в тексте остаются обычные символы-фолбэки).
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

/** PNL в процентах со знаком: +53% / −12.3% (минус — типографский). */
export function fmtPnl(v) {
  const n = Number(v);
  if (v == null || !Number.isFinite(n)) return "n/a";
  const r = round(n, 1);
  if (r === 0) return "0%";
  return `${r > 0 ? "+" : "−"}${Math.abs(r)}%`;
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

export const stageShort = (migrated) => (migrated ? "🔵 PumpSwap" : "🟢 Bonding curve");

/** Подпись с адресом контракта (чтобы новичок понимал, что это за строка). */
export function caLine(mint) {
  return `📜 Контракт (CA): <code>${esc(mint)}</code>`;
}

function numOrNull(v) {
  const n = Number(v);
  return v == null || !Number.isFinite(n) ? null : n;
}

/** «4 (держат 3 · продают 1)» — если разбивка известна, иначе просто число/n/a. */
function flowText(total, holding, selling) {
  if (total == null) return "n/a";
  if (holding == null && selling == null) return String(total);
  const parts = [];
  if (holding != null) parts.push(`держат ${holding}`);
  if (selling != null) parts.push(`продают ${selling}`);
  return `${total} (${parts.join(" · ")})`;
}

const EXIT_NOTE = {
  time: "по времени",
  trail: "откат от пика",
  crash: "резкий обвал за цикл",
  stop: "стоп-лосс −30%",
  ai: "решение ИИ",
  new_signal: "новый сигнал",
  day_end: "конец дня UTC",
};

export function exitReasonText(rec) {
  if (rec.exitNote) return String(rec.exitNote);
  const base = EXIT_NOTE[rec.exitReason] || "выход";
  return base;
}

/* ------------------------------------------------------------------ *
 * Общие блоки карточки (используются в обычном сигнале и NARRATIVE KOL)
 * ------------------------------------------------------------------ */

/** Строки блока «Рынок». */
function marketLines(f) {
  const out = [];
  out.push("📊 <b>Рынок</b>");
  out.push(`• MC: <b>${fmtUsd(f.mcUsd)}</b>`);
  out.push(`• Ликвидность: ${fmtUsd(f.liqUsd)} · ${fmtPct(f.liqMcPct)} от MC`);
  const vol5 = numOrNull(f.vol?.m5);
  const buys5 = numOrNull(f.txns?.buys5);
  const sells5 = numOrNull(f.txns?.sells5);
  const trade = [];
  if (vol5 != null && vol5 > 0) trade.push(`объём 5м: ${fmtUsd(vol5)}`);
  if (buys5 != null && sells5 != null) trade.push(`сделки 5м: ${Math.round(buys5)} покупок / ${Math.round(sells5)} продаж`);
  if (trade.length) out.push(`• ${trade.join(" · ")}`);
  out.push(`• Возраст: ${fmtAge(f.ageMin)}`);
  return out;
}

/** Строки блока «Холдеры». */
function holderLines(f) {
  const out = [];
  out.push("👥 <b>Холдеры</b>");
  out.push(`• Всего: ${f.holders != null ? Math.round(f.holders) : "n/a"}`);
  out.push(`• Топ-10 держателей (без пула): ${fmtPct(f.top10AdjustedPct)}`);
  const bundle = f.bundleWallets != null
    ? `${f.bundleWallets} ${plural(f.bundleWallets, "кошелёк", "кошелька", "кошельков")}${f.bundlePct != null ? ` (${round(f.bundlePct, 1)}% supply)` : ""}`
    : "n/a";
  out.push(`• Бандлы/кластеры: ${bundle}`);
  return out;
}

/** Строки блока «Активность» (киты/KOL/смарт — держат или продают). */
function activityLines(f) {
  const out = [];
  out.push("🐋 <b>Активность</b>");
  out.push(`• Киты: ${flowText(f.whales, f.whalesHolding, f.whalesSelling)}`);
  out.push(`• Инфлюенсеры (KOL): ${flowText(f.kols, f.kolsHolding, f.kolsSelling)}`);
  out.push(`• Смарт-кошельки (проверенные): ${flowText(f.smartBuyers, f.smartHolding, f.smartSelling)}`);
  if (f.earlyHolders != null) out.push(`• Ранние покупатели (держат): ${f.earlyHolders}`);
  out.push(`• Organic volume: ${f.organicPct != null ? `${Math.round(f.organicPct)}%` : "n/a"}`);
  const trader = [];
  if (f.wallets != null) trader.push(`кошельков ${f.wallets}`);
  if (f.tradesPerWallet != null) trader.push(`сделок/кошелёк ${f.tradesPerWallet}`);
  if (f.topWalletSharePct != null) trader.push(`топ-кошелёк ${fmtPct(f.topWalletSharePct)} объёма`);
  if (trader.length) out.push(`• ${trader.join(" · ")}`);
  if (f.freshWalletsPct != null) {
    out.push(`• Свежие кошельки (новые, без истории): ${f.freshWalletsPct}%${f.freshWalletsPct > 30 ? " ⚠️" : ""}`);
  }
  if (f.sync) {
    let tail = "";
    if (f.sync === "LOW") tail = " ⚠️ соцсети шумят, денег в ончейне нет";
    else if (f.sync === "HIGH") tail = " — всё честно";
    out.push(`• Sync: Social ${f.socialHeat ?? "n/a"} · On-chain ${f.onChainFlow ?? "n/a"} → <b>${esc(f.sync)}</b>${tail}`);
  }
  if (f.watchers != null) out.push(`• 👁 Наблюдают за 5 мин: ${f.watchers}`);
  return out;
}

/** Блок ИИ-риска (цитатой): score, рагпул, сильные стороны и риски с пояснениями. */
function riskBlock(risk, { limit = 5, prosLimit = 3, title = "🤖 <b>ИИ-анализ</b>" } = {}) {
  const out = [];
  if (!risk) return out;
  out.push(title);
  const ai = [];
  ai.push(`AI Risk Score: <b>${risk.score}/100</b> · ${esc(risk.levelRu || risk.level)}`);
  ai.push(`Риск рагпула: ${risk.rugPct}% · ${esc(risk.rugLevel)}`);
  const pros = Array.isArray(risk.pros) ? risk.pros.slice(0, prosLimit) : [];
  if (pros.length) {
    ai.push("✅ Сильные стороны:");
    for (const p of pros) {
      const note = p.note ? `: ${esc(p.note)}` : "";
      ai.push(`• ${esc(p.label)} — ${esc(p.detail)}${note}`);
    }
  }
  if (risk.reasons?.length) {
    ai.push("⚠️ Риски:");
    for (const r of risk.reasons.slice(0, limit)) {
      const note = r.note ? `: ${esc(r.note)}` : "";
      ai.push(`• ${esc(r.label)} — ${esc(r.detail)} (+${r.points})${note}`);
    }
  }
  out.push(`<blockquote>${ai.join("\n")}</blockquote>`);
  return out;
}

function footerLines(mint, { links = ["axiom", "pumpfun", "dexscreener", "rugcheck"] } = {}) {
  const names = { axiom: "Axiom", pumpfun: "pump.fun", dexscreener: "DexScreener", rugcheck: "RugCheck" };
  const out = [];
  out.push(`🔗 ${links.map((k) => `<a href="${LINKS[k](mint)}">${names[k]}</a>`).join(" · ")}`);
  out.push(caLine(mint));
  return out;
}

/**
 * Обычный сигнал.
 * @param {object} f факты
 * @param {object} risk результат riskScore()
 * @param {{aiText?:string|null, now?:number}} [opts]
 */
export function formatSignal(f, risk, { aiText = null, now = Date.now() } = {}) {
  const lines = [];
  const sym = esc(String(f.symbol || "?").replace(/^\$/, ""));
  let head = `🚨 <b>$${sym}</b> · Solana · ${stageShort(f.migrated)}`;
  if (f.discover) head += " · Discover ✓";
  head += " · 🆕 новый кол";
  lines.push(head);
  if (f.strong) {
    const why = Array.isArray(f.strongReasons) && f.strongReasons.length ? ` — ${esc(f.strongReasons.join(" · "))}` : "";
    lines.push(`💎 <b>СИЛЬНЫЙ СИГНАЛ</b>${why}`);
  }
  lines.push("");
  lines.push(...marketLines(f));
  lines.push("");
  lines.push(...holderLines(f));
  lines.push("");
  lines.push(...activityLines(f));
  lines.push("");
  lines.push(...riskBlock(risk, { limit: 5 }));
  if (aiText) lines.push(`💬 Итог ИИ: ${esc(aiText)}`);
  lines.push("");
  lines.push(...footerLines(f.mint));
  return lines.join("\n");
}

/* ------------------------------------------------------------------ *
 * Живая карточка, ИТОГ (PNL на выходе), NARRATIVE KOL, ИТОГИ ДНЯ
 * Записи rec — из state.signals (см. src/tracker.mjs).
 * ------------------------------------------------------------------ */

function recSym(rec) {
  return esc(String(rec?.symbol || "?").replace(/^\$/, ""));
}

function recMetaLine(rec) {
  const m = rec.meta || {};
  const parts = [];
  if (m.holders != null) parts.push(`холдеры ${Math.round(m.holders)}`);
  if (m.top10AdjustedPct != null) parts.push(`топ-10 ${fmtPct(m.top10AdjustedPct)}`);
  if (m.organicPct != null) parts.push(`organic ${Math.round(m.organicPct)}%`);
  if (m.freshWalletsPct != null) parts.push(`свежие ${m.freshWalletsPct}%`);
  return parts.length ? parts.join(" · ") : null;
}

function recTraderLine(m) {
  const parts = [];
  if (m.whales != null) parts.push(`киты ${m.whales}${m.whalesHolding != null || m.whalesSelling != null ? ` (${m.whalesHolding ?? 0} держат · ${m.whalesSelling ?? 0} продают)` : ""}`);
  if (m.kols != null) parts.push(`KOL ${m.kols}`);
  if (m.smartBuyers != null) parts.push(`смарт ${m.smartBuyers}`);
  return parts.length ? parts.join(" · ") : null;
}

/** Живая карточка активного сигнала: вход/сейчас, PNL, максимум, риск «на сейчас». */
export function formatLiveCard(rec, { risk = null, aiNote = null, now = Date.now() } = {}) {
  const lines = [];
  const isNarr = rec.kind === "narrative";
  lines.push(
    isNarr
      ? `❗ <b>NARRATIVE KOL | $${recSym(rec)}</b> · Solana · ${stageShort(rec.migrated)}`
      : `🚨 <b>$${recSym(rec)}</b> · Solana · ${stageShort(rec.migrated)}`
  );
  if (isNarr && rec.keyword) lines.push(`🔥 Тема: «${esc(rec.keyword)}»`);
  lines.push("<i>живая карточка · обновляется каждые 3–4 минуты</i>");
  lines.push("");
  lines.push(`💰 Вход: MC ${fmtUsd(rec.entryMc)} → сейчас: MC ${fmtUsd(rec.lastMc ?? rec.peakMc)}`);
  lines.push(`📈 PNL сейчас: <b>${fmtPnl(rec.lastPnlPct)}</b> · максимум: <b>${fmtPnl(rec.maxPnlPct)}</b> (MC ${fmtUsd(rec.peakMc)})`);
  lines.push(`⏱ В сделке: ${fmtDurMin((now - Number(rec.at || now)) / 60_000)}`);
  if (rec.kept) {
    lines.push(`🔥 <b>Растёт дальше</b> — пик ${fmtPnl(rec.maxPnlPct)}, не закрываю по времени: продаём только на обвале`);
  }
  const meta = recMetaLine(rec);
  const trader = recTraderLine(rec.meta || {});
  if (meta) lines.push(`👥 ${esc(meta)}`);
  if (trader) lines.push(`🐋 ${esc(trader)}`);
  if (aiNote) lines.push(`🧠 ${esc(aiNote)}`);
  if (risk) {
    lines.push("");
    lines.push(...riskBlock(risk, { limit: 3, prosLimit: 2, title: "🤖 <b>ИИ-анализ сейчас</b>" }));
  }
  lines.push("");
  lines.push(...footerLines(rec.mint, { links: ["axiom", "pumpfun", "dexscreener"] }));
  return lines.join("\n");
}

/** ИТОГ закрытого сигнала: PNL на выходе (±), причина выхода, максимум. */
export function formatResultCard(rec, { now = Date.now() } = {}) {
  const lines = [];
  const isNarr = rec.kind === "narrative";
  const pnl = numOrNull(rec.exitPnlPct) ?? numOrNull(rec.lastPnlPct) ?? 0;
  const win = pnl > 0;
  const closedAt = Number(rec.closedAt ?? now);
  const at = Number(rec.at || now);

  const head = isNarr
    ? `❗ <b>NARRATIVE KOL | ИТОГ: $${recSym(rec)}</b> · PNL <b>${fmtPnl(pnl)}</b>`
    : `${win ? "✅" : "🔻"} <b>ИТОГ: $${recSym(rec)}</b> · PNL <b>${fmtPnl(pnl)}</b>`;
  lines.push(head);
  if (isNarr && rec.keyword) lines.push(`🔥 Тема: «${esc(rec.keyword)}»`);
  lines.push("");
  lines.push(`• Вход: MC ${fmtUsd(rec.entryMc)}`);
  lines.push(`• Выход: MC ${fmtUsd(rec.exitMc ?? rec.lastMc ?? rec.peakMc)} → PNL <b>${fmtPnl(pnl)}</b>`);
  lines.push(`• Причина выхода: ${esc(exitReasonText(rec))}`);
  lines.push(`• Максимум в сделке: MC ${fmtUsd(rec.peakMc)} (${fmtPnl(rec.maxPnlPct)})`);
  lines.push(`• В сделке: ${fmtDurMin((closedAt - at) / 60_000)}`);
  lines.push("");
  lines.push(caLine(rec.mint));
  lines.push(`🔗 <a href="${LINKS.dexscreener(rec.mint)}">DexScreener</a> · <a href="${LINKS.axiom(rec.mint)}">Axiom</a>`);
  return lines.join("\n");
}

/**
 * NARRATIVE KOL — срочный пост по горячей теме (отдельный от обычного сигнала).
 * @param {object} rec запись сигнала (kind:"narrative", keyword, factsSnapshot, meta)
 * @param {{risk?:object|null, count?:number, now?:number}} [opts]
 */
export function formatNarrative(rec, { risk = null, count = 0, now = Date.now() } = {}) {
  const lines = [];
  const f = rec.factsSnapshot || null;
  const name = rec.name ? ` — ${esc(rec.name)}` : "";
  const kw = esc(rec.keyword || "?");
  lines.push(`🎯 <b>NARRATIVE KOL · ГОРЯЧАЯ ТЕМА</b>`);
  lines.push(`❗ <b>$${recSym(rec)}${name}</b> · Solana · ${stageShort(rec.migrated)}`);
  lines.push("");
  const n = count || rec.narrativeCount || null;
  const peers = Array.isArray(rec.peers) ? rec.peers : [];
  // «Пост-сводка» в стиле ленты: что происходит вокруг темы (из трендов/бустов, без выдумок)
  const tickers = peers.map((p) => `$${String(p.symbol || "?").replace(/^\$/, "")}`).slice(0, 8);
  if (tickers.length) lines.push(`🐦 <b>Лента темы «${kw}»</b>: ${esc(tickers.slice(0, 5).join(" · "))}${tickers.length > 5 ? " …" : ""}`);
  lines.push(`🔥 Тема «${kw}»: ${n ? `${n} токенов с этим словом ` : ""}в трендах/бустах — тема разгоняется, и этот токен — один из лидеров движения.`);
  if (peers.length) {
    const ai = [];
    ai.push(`Сейчас в теме «${rec.keyword}» на радаре:`);
    for (const p of peers.slice(0, 6)) ai.push(`• $${esc(String(p.symbol || "?").replace(/^\$/, ""))} — MC ${fmtUsd(p.mcUsd)}`);
    lines.push(`<blockquote>${ai.join("\n")}</blockquote>`);
  }
  lines.push(`<i>NARRATIVE KOL — отдельный пост по нарративу: живёт своей карточкой, закрывается ИТОГОМ и идёт в итоги дня.</i>`);
  lines.push("");
  if (f) {
    lines.push(...marketLines(f));
    lines.push("");
    lines.push(...holderLines(f));
    lines.push("");
    lines.push(...activityLines(f));
    lines.push("");
    lines.push(...riskBlock(risk, { limit: 5 }));
  } else {
    lines.push(`🚀 MC: ${fmtUsd(rec.entryMc)} · ${stageShort(rec.migrated)}`);
    const meta = recMetaLine(rec);
    if (meta) lines.push(`👥 ${esc(meta)}`);
  }
  lines.push("");
  lines.push(...footerLines(rec.mint));
  return lines.join("\n");
}

/**
 * Итоги дня UTC: по PNL на выходе, лучший/худший, симуляция «старт 1 SOL».
 * @param {object} stats результат dayStats()
 */
export function formatDaySummary(stats, { now = Date.now() } = {}) {
  const lines = [];
  lines.push(`📊 <b>ИТОГИ ДНЯ · ${esc(stats.date)} (UTC)</b>`);
  lines.push("");
  // NARRATIVE KOL показываем всегда (даже 0) — чтобы было видно, сколько таких постов было за день
  lines.push(`Сигналов: <b>${stats.total}</b> · NARRATIVE KOL: <b>${Number(stats.narrativeCount) || 0}</b>`);
  lines.push(`🟢 в плюсе: ${stats.wins} · 🔴 в минусе: ${stats.losses}`);
  lines.push(`🎯 Винрейт: <b>${stats.winrate}%</b>`);
  if (stats.best) lines.push(`🏆 Лучший: $${esc(stats.best.symbol || "?")} ${fmtPnl(stats.best.exitPnlPct)}`);
  if (stats.worst) lines.push(`💀 Худший: $${esc(stats.worst.symbol || "?")} ${fmtPnl(stats.worst.exitPnlPct)}`);
  lines.push("");
  const start = numOrNull(stats.startSol) ?? 1;
  const bal = numOrNull(stats.balanceSol) ?? start;
  if (stats.total > 0) {
    // ОБЩИЙ PNL = тот же расчёт, что и «1 SOL → …»: компаунд по лучшей точке графика каждой сделки
    const totalPct = numOrNull(stats.compoundPct) ?? (start > 0 ? (bal / start - 1) * 100 : 0);
    const xs = numOrNull(stats.xs) ?? (start > 0 ? bal / start : 1);
    lines.push(`📈 <b>ОБЩИЙ PNL</b> за день: <b>${fmtPnl(totalPct)}</b>`);
    lines.push(`💼 Если заходить во все сигналы дня по 100% баланса (старт ${start} SOL):`);
    lines.push(`<b>${start} SOL → ${round(bal, 3)} SOL (${fmtPnl(totalPct)}) · 🚀 ×${round(xs, 2)}</b>`);
  } else {
    lines.push(`💼 Сделок за день не было — баланс без изменений: ${start} SOL`);
  }
  return lines.join("\n");
}
