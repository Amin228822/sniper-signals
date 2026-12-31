/* Chain Radar — Telegram Mini App (чистый JS, без сборщиков и зависимостей).
 * Быстрая проверка токена Solana по публичному API DexScreener + риск-бейдж.
 * Это не финансовая рекомендация (NFA / DYOR). */
"use strict";

const CONFIG = {
  BOT_USERNAME: "chain_radarr_bot", // фактический бот (тот же, что шлёт алерты)
  CHANNEL_USERNAME: "@Onchain_radar_alerts", // канал, куда пишет бот алертов (sniper-signals)
  DEX_API: "https://api.dexscreener.com/latest/dex/tokens/",
  AXIOM: "https://axiom.trade/meme/",
  DEXSCREENER: "https://dexscreener.com/solana/",
  FETCH_TIMEOUT_MS: 12000,
};

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function shorten(addr, n = 4) {
  const s = String(addr || "");
  if (s.length <= n * 2 + 1) return s;
  return `${s.slice(0, n)}…${s.slice(-n)}`;
}

function isValidMint(value) {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(value || "").trim());
}

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function fmtUsd(v) {
  const n = toNum(v);
  if (n == null) return "n/a";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}k`;
  return `$${n >= 10 ? Math.round(n) : n.toFixed(2)}`;
}

function fmtPrice(v) {
  const n = toNum(v);
  if (n == null) return "n/a";
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  if (n >= 0.0001) return `$${n.toFixed(6).replace(/0+$/, "").replace(/\.$/, "")}`;
  return `$${n.toExponential(2)}`;
}

function fmtAge(ms) {
  const n = toNum(ms);
  if (n == null) return "n/a";
  const min = Math.floor(n / 60000);
  if (min < 60) return `${Math.max(1, min)}м`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}ч`;
  return `${Math.floor(h / 24)}д`;
}

function computeLiqMc(liq, mc) {
  if (!(liq > 0) || !(mc > 0)) return null;
  return (liq / mc) * 100;
}

function ratioClass(pct) {
  if (pct == null) return "badge-mid";
  if (pct >= 10) return "badge-good";
  if (pct >= 3) return "badge-mid";
  return "badge-bad";
}

function pickPair(list) {
  const pairs = Array.isArray(list) ? list.filter((p) => p && typeof p === "object") : [];
  if (!pairs.length) return null;
  let best = pairs[0];
  let bestLiq = toNum(best?.liquidity?.usd) || 0;
  for (const p of pairs.slice(1)) {
    const liq = toNum(p?.liquidity?.usd) || 0;
    if (liq > bestLiq) {
      best = p;
      bestLiq = liq;
    }
  }
  return best;
}

function buildCard(mint, pair) {
  const mc = toNum(pair?.marketCap) ?? toNum(pair?.fdv);
  const liq = toNum(pair?.liquidity?.usd);
  const created = toNum(pair?.pairCreatedAt);
  return {
    mint,
    name: String(pair?.baseToken?.name || "Unknown").trim(),
    symbol: String(pair?.baseToken?.symbol || "?").trim(),
    pairAddress: String(pair?.pairAddress || ""),
    dexId: String(pair?.dexId || ""),
    priceUsd: toNum(pair?.priceUsd),
    marketCap: mc,
    fdv: toNum(pair?.fdv),
    liquidityUsd: liq,
    volume24h: toNum(pair?.volume?.h24),
    volume1h: toNum(pair?.volume?.h1),
    liqMcPct: computeLiqMc(liq, mc),
    ageMs: created ? Math.max(0, Date.now() - created) : null,
    urlDex: CONFIG.DEXSCREENER + mint,
    urlAxiom: CONFIG.AXIOM + mint,
  };
}

function evaluateRisk(card) {
  const critical = [];
  const medium = [];
  if (card.liquidityUsd != null && card.liquidityUsd < 10000) critical.push("Ликвидность меньше $10k");
  if (card.liqMcPct != null && card.liqMcPct < 3) critical.push("Liq/MC меньше 3% — тонкий стакан");
  if (card.volume24h != null && card.volume24h < 5000) medium.push("Объём за 24ч меньше $5k");
  if (card.ageMs != null && card.ageMs < 3600000) medium.push("Токен младше 1 часа");
  if (card.marketCap == null) medium.push("Капитализация неизвестна");

  if (critical.length) return { level: "Высокий риск", cls: "badge-bad", reasons: [...critical, ...medium] };
  if (medium.length) return { level: "Средний риск", cls: "badge-mid", reasons: medium };
  return { level: "Низкий риск", cls: "badge-good", reasons: [] };
}

function metric(label, value) {
  return `<div class="metric"><div class="label">${escapeHtml(label)}</div><div class="value">${escapeHtml(value)}</div></div>`;
}

function renderCard(card, risk) {
  const liqMcText = card.liqMcPct != null ? `${card.liqMcPct.toFixed(1)}%` : "n/a";
  const liqMcCls = ratioClass(card.liqMcPct);
  const reasonsHtml = risk.reasons.length
    ? `<ul class="reasons">${risk.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>`
    : "";
  const html = `
    <div class="card-head">
      <div>
        <div class="token-name">${escapeHtml(card.name)}<span class="token-symbol">$${escapeHtml(card.symbol)}</span></div>
        <div class="token-addr">${escapeHtml(shorten(card.mint, 6))}</div>
      </div>
      <span class="badge ${risk.cls}">${escapeHtml(risk.level)}</span>
    </div>
    <div class="metrics">
      ${metric("Price", fmtPrice(card.priceUsd))}
      ${metric("Market Cap", fmtUsd(card.marketCap))}
      ${metric("Liquidity", fmtUsd(card.liquidityUsd))}
      ${metric("Volume 24h", fmtUsd(card.volume24h))}
      <div class="metric"><div class="label">Liq/MC</div><div class="value"><span class="badge ${liqMcCls}">${escapeHtml(liqMcText)}</span></div></div>
      ${metric("Возраст", fmtAge(card.ageMs))}
    </div>
    ${reasonsHtml}
    <div class="links">
      <button type="button" class="btn btn-ghost" data-url="${escapeHtml(card.urlDex)}">Открыть в DexScreener</button>
      <button type="button" class="btn btn-ghost" data-url="${escapeHtml(card.urlAxiom)}">Открыть в Axiom</button>
    </div>
    <div class="nfa">Это не финансовая рекомендация (NFA / DYOR). Мемкоины крайне рискованны.</div>
  `;
  const cardEl = $("card");
  cardEl.innerHTML = html;
  cardEl.classList.remove("hidden");
}

function setError(msg) {
  const el = $("error");
  el.textContent = msg;
  el.classList.remove("hidden");
}

function clearError() {
  const el = $("error");
  el.textContent = "";
  el.classList.add("hidden");
}

function setLoading(on) {
  const btn = $("checkBtn");
  btn.disabled = Boolean(on);
  btn.textContent = on ? "Проверяю…" : "Проверить";
}

async function checkToken() {
  const input = $("mintInput");
  const mint = String(input.value || "").trim();
  if (!isValidMint(mint)) {
    setError("Это не похоже на Solana mint-адрес: нужно 32–44 символа Base58.");
    return;
  }
  clearError();
  setLoading(true);
  $("card").classList.add("hidden");
  try {
    const signal = typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(CONFIG.FETCH_TIMEOUT_MS) : undefined;
    const res = await fetch(CONFIG.DEX_API + encodeURIComponent(mint), { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const pair = pickPair(json && json.pairs);
    if (!pair) {
      setError("Токен не найден на DexScreener (или у него ещё нет пар).");
      return;
    }
    const card = buildCard(mint, pair);
    const risk = evaluateRisk(card);
    renderCard(card, risk);
  } catch (e) {
    const isTimeout = e && (e.name === "TimeoutError" || e.name === "AbortError");
    const msg = isTimeout
      ? "DexScreener не ответил вовремя — попробуй ещё раз."
      : `Не удалось получить данные: ${e && e.message ? e.message : e}`;
    setError(msg);
  } finally {
    setLoading(false);
  }
}

/* ---------------------------------------------------------------- история колов */

const STATE_URL = "https://raw.githubusercontent.com/Amin228822/sniper-signals/main/state/state.json";
const hist = { items: [], selectedMint: null, loadedAt: 0, loading: false };

function fmtPctSigned(v) {
  const n = Number(v) || 0;
  const r = Math.round(n * 10) / 10;
  if (r === 0) return "0%";
  return `${r > 0 ? "+" : "−"}${Math.abs(r)}%`;
}

function fmtMc(v) {
  const n = Number(v) || 0;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}k`;
  return `$${Math.round(n)}`;
}

function fmtClock(ts) {
  if (!ts) return "—";
  const d = new Date(Number(ts));
  const p = (x) => String(x).padStart(2, "0");
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

function fmtDurShort(ms) {
  const min = Math.max(0, Math.round((Number(ms) || 0) / 60000));
  if (min < 60) return `${min}м`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  if (h < 24) return rest ? `${h}ч ${rest}м` : `${h}ч`;
  return `${Math.floor(h / 24)}д`;
}

function histPnl(rec) {
  if (rec.exitPnlPct != null) return Number(rec.exitPnlPct);
  if (Number.isFinite(Number(rec.lastPnlPct))) return Number(rec.lastPnlPct);
  return Number(rec.maxPnlPct) || 0;
}

function normalizeSignal(s) {
  return {
    mint: String(s.mint || ""),
    symbol: String(s.symbol || "?").replace(/^\$/, ""),
    kind: s.kind || "signal",
    status: s.status || "closed",
    at: Number(s.at || 0),
    closedAt: Number(s.closedAt || 0),
    entryMc: Number(s.entryMc || 0),
    peakMc: Number(s.peakMc || 0),
    lastMc: Number(s.lastMc || 0),
    exitMc: Number(s.exitMc || 0),
    maxPnlPct: Number(s.maxPnlPct || 0),
    lastPnlPct: Number(s.lastPnlPct || 0),
    exitPnlPct: s.exitPnlPct == null ? null : Number(s.exitPnlPct),
    exitReason: s.exitReason || "",
    exitNote: s.exitNote || "",
    series: Array.isArray(s.series) ? s.series.filter((p) => Array.isArray(p) && p.length === 2) : [],
  };
}

async function loadHist(force = false) {
  if (!force && hist.items.length && Date.now() - hist.loadedAt < 60000) return hist.items;
  hist.loading = true;
  try {
    const signal = typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined;
    const res = await fetch(`${STATE_URL}?t=${Date.now()}`, { signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const list = Array.isArray(json.signals) ? json.signals.map(normalizeSignal).filter((x) => x.mint && x.symbol) : [];
    list.sort((a, b) => (b.closedAt || b.at) - (a.closedAt || a.at));
    hist.items = list.slice(0, 40);
    hist.loadedAt = Date.now();
    return hist.items;
  } finally {
    hist.loading = false;
  }
}

function renderHistList() {
  const box = $("histList");
  if (!box) return;
  if (!hist.items.length) {
    box.innerHTML = `<div class="hint">Колов пока нет — бот ещё не публиковал сигналы.</div>`;
    return;
  }
  box.innerHTML = hist.items
    .map((it) => {
      const p = histPnl(it);
      const cls = p >= 0 ? "pos" : "neg";
      const mark = p >= 0 ? "🟢" : "🔴";
      const tag = it.kind === "narrative" ? "🎯 " : "";
      const sub = it.status === "active" ? "активен" : fmtDurShort((it.closedAt || it.at) - it.at);
      const active = hist.selectedMint === it.mint ? " active" : "";
      return (
        `<button type="button" class="hist-row${active}" data-mint="${escapeHtml(it.mint)}">` +
        `<span class="hist-sym">${mark} ${tag}$${escapeHtml(it.symbol)}<span class="hist-sub">${escapeHtml(sub)}</span></span>` +
        `<span class="hist-pnl ${cls}">${escapeHtml(fmtPctSigned(p))}</span>` +
        `</button>`
      );
    })
    .join("");
}

/** Свечи 5 минут по капитализации из ряда sig.series (или 3 точки: вход → пик → выход). */
function buildCandles(rec) {
  const pts = (rec.series || []).filter((p) => Number(p[1]) > 0).map((p) => [Number(p[0]), Number(p[1])]);
  if (pts.length >= 2) {
    const buckets = new Map();
    for (const [t, mc] of pts) {
      const b = Math.floor(t / 300000) * 300000;
      const cur = buckets.get(b);
      if (!cur) buckets.set(b, { t: b, o: mc, h: mc, l: mc, c: mc });
      else {
        cur.h = Math.max(cur.h, mc);
        cur.l = Math.min(cur.l, mc);
        cur.c = mc;
      }
    }
    return [...buckets.values()].sort((a, b) => a.t - b.t);
  }
  // старая запись без ряда: рисуем по трём известным точкам
  const t0 = rec.at;
  const t1 = rec.closedAt || rec.at + 60000;
  const tm = rec.at + Math.round((t1 - rec.at) / 2);
  const entry = rec.entryMc;
  const peak = rec.peakMc || entry;
  const exit = rec.exitMc || rec.lastMc || peak;
  if (!(entry > 0)) return [];
  return [
    { t: t0, o: entry, h: entry, l: entry, c: entry },
    { t: tm, o: entry, h: Math.max(entry, peak), l: Math.min(entry, peak), c: peak },
    { t: t1, o: peak, h: Math.max(peak, exit), l: Math.min(peak, exit), c: exit },
  ];
}

function drawHistChart(rec) {
  const wrap = $("histChartWrap");
  const canvas = $("histChart");
  if (!wrap || !canvas || !canvas.getContext) return;
  wrap.classList.remove("hidden");
  const head = $("histChartHead");
  const legend = $("histLegend");
  const pnl = histPnl(rec);
  const pnlCls = pnl >= 0 ? "pos" : "neg";

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = Math.max(280, Math.round(canvas.clientWidth || wrap.clientWidth || 320));
  const cssH = Math.round(Math.min(320, Math.max(200, cssW * 0.5)));
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  canvas.style.height = `${cssH}px`;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  head.innerHTML =
    `<b>$${escapeHtml(rec.symbol)}</b> · ${rec.kind === "narrative" ? "🎯 NARRATIVE KOL · " : ""}` +
    `PNL <span class="hist-pnl ${pnlCls}">${escapeHtml(fmtPctSigned(pnl))}</span>` +
    `${rec.status !== "active" ? ` · ${escapeHtml(fmtClock(rec.closedAt))} UTC` : " · активен"}`;

  const candles = buildCandles(rec);
  if (!candles.length) {
    legend.innerHTML = `<span>Нет данных для графика.</span>`;
    return;
  }

  const padL = 8;
  const padR = 54;
  const padT = 10;
  const padB = 16;
  const plotW = cssW - padL - padR;
  const plotH = cssH - padT - padB;

  const marks = [];
  if (rec.entryMc > 0) marks.push({ v: rec.entryMc, color: "#4da3ff" });
  if (rec.peakMc > 0) marks.push({ v: rec.peakMc, color: "#ffcc00" });
  const exitVal = rec.status === "active" ? rec.lastMc || rec.entryMc : rec.exitMc || rec.lastMc || rec.peakMc;
  if (exitVal > 0) marks.push({ v: exitVal, color: pnl >= 0 ? "#00ffcc" : "#ff0055" });

  const vals = [];
  for (const c of candles) vals.push(c.h, c.l);
  for (const m of marks) vals.push(m.v);
  let max = Math.max(...vals);
  let min = Math.min(...vals);
  if (!(max > min)) {
    max = min * 1.05 || 1;
    min = min * 0.95 || 0;
  }
  const span = max - min;
  max += span * 0.06;
  min -= span * 0.06;
  const yOf = (v) => padT + ((max - v) / (max - min)) * plotH;
  const n = candles.length;
  const step = plotW / Math.max(1, n);
  const bodyW = Math.max(2, Math.min(12, Math.floor(step * 0.62)));

  // сетка + подписи MC справа
  ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textBaseline = "middle";
  for (let i = 0; i <= 3; i++) {
    const v = min + ((max - min) * i) / 3;
    const y = Math.round(yOf(v)) + 0.5;
    ctx.strokeStyle = "rgba(139,148,158,0.18)";
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(139,148,158,0.85)";
    ctx.fillText(fmtMc(v), padL + plotW + 6, y);
  }

  // свечи
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const x = padL + i * step + step / 2;
    const up = c.c >= c.o;
    ctx.strokeStyle = up ? "#00ffcc" : "#ff0055";
    ctx.fillStyle = up ? "#00ffcc" : "#ff0055";
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, yOf(c.h));
    ctx.lineTo(Math.round(x) + 0.5, yOf(c.l));
    ctx.stroke();
    const yO = yOf(c.o);
    const yC = yOf(c.c);
    const top = Math.min(yO, yC);
    const h = Math.max(2, Math.abs(yC - yO));
    ctx.fillRect(x - bodyW / 2, top, bodyW, h);
  }

  // уровни: вход / максимум / выход
  for (const m of marks) {
    const y = Math.round(yOf(m.v)) + 0.5;
    ctx.strokeStyle = m.color;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  legend.innerHTML =
    `<span style="color:#4da3ff">🔵 вход ${escapeHtml(fmtMc(rec.entryMc))} (${escapeHtml(fmtClock(rec.at))})</span>` +
    `<span style="color:#ffcc00">🟡 пик ${escapeHtml(fmtMc(rec.peakMc))} (${escapeHtml(fmtPctSigned(rec.maxPnlPct))})</span>` +
    `<span style="color:${pnl >= 0 ? "#00ffcc" : "#ff0055"}">${pnl >= 0 ? "🟢" : "🔴"} выход ${escapeHtml(fmtMc(exitVal))} (${escapeHtml(fmtPctSigned(pnl))})</span>` +
    (rec.exitNote || rec.exitReason ? `<span>📌 ${escapeHtml(rec.exitNote || rec.exitReason)}</span>` : "");
}

function selectHist(mint) {
  hist.selectedMint = mint;
  renderHistList();
  const rec = hist.items.find((x) => x.mint === mint);
  if (rec) drawHistChart(rec);
}

async function refreshHist(force = false) {
  try {
    await loadHist(force);
    renderHistList();
    if (hist.selectedMint) {
      const rec = hist.items.find((x) => x.mint === hist.selectedMint);
      if (rec) drawHistChart(rec);
    }
  } catch (e) {
    const el = $("histError");
    if (!el) return;
    el.textContent = `Не удалось загрузить историю: ${e && e.message ? e.message : e}`;
    el.classList.remove("hidden");
  }
}

function initHist() {
  const box = $("histList");
  if (box) {
    box.addEventListener("click", (e) => {
      const row = e.target && e.target.closest ? e.target.closest("[data-mint]") : null;
      if (row) selectHist(row.getAttribute("data-mint"));
    });
  }
  refreshHist(true);
  // обновление раз в 5 минут (свечи по 5 минут)
  setInterval(() => refreshHist(true), 5 * 60 * 1000);
}

function tg() {
  return window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
}

/* Новогодний снег на фоне (canvas, без зависимостей; уважает prefers-reduced-motion). */
function initSnow() {
  const canvas = $("snow");
  if (!canvas || !canvas.getContext) return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const ctx = canvas.getContext("2d");
  const DPR = Math.min(2, window.devicePixelRatio || 1);
  let w = 0;
  let h = 0;
  let flakes = [];

  const newFlake = (anywhere) => {
    const r = Math.random();
    return {
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : -12,
      r: 0.8 + r * 2.2,
      sp: 12 + Math.random() * 26, // px/сек
      drift: (Math.random() - 0.5) * 16,
      ph: Math.random() * Math.PI * 2,
      a: 0.35 + Math.random() * 0.55,
    };
  };

  const resize = () => {
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.max(1, Math.floor(w * DPR));
    canvas.height = Math.max(1, Math.floor(h * DPR));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const count = Math.max(28, Math.min(90, Math.round((w * h) / 16000)));
    flakes = new Array(count).fill(0).map(() => newFlake(true));
  };

  let last = performance.now();
  const frame = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      f.y += f.sp * dt;
      f.ph += dt * 1.4;
      f.x += Math.sin(f.ph) * 10 * dt + f.drift * dt;
      if (f.y - 6 > h || f.x < -24 || f.x > w + 24) flakes[i] = newFlake(false);
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${f.a.toFixed(2)})`;
      ctx.fill();
    }
    window.requestAnimationFrame(frame);
  };

  resize();
  window.addEventListener("resize", resize);
  window.requestAnimationFrame(frame);
}

function openExternal(url) {
  const app = tg();
  if (app && typeof app.openLink === "function") app.openLink(url, { try_instant_view: false });
  else window.open(url, "_blank", "noopener");
}

function openTelegram(url) {
  const app = tg();
  if (app && typeof app.openTelegramLink === "function") app.openTelegramLink(url);
  else window.open(url, "_blank", "noopener");
}

function showModal(title, text) {
  $("modalTitle").textContent = title;
  $("modalText").textContent = text;
  $("modal").classList.remove("hidden");
}

function hideModal() {
  $("modal").classList.add("hidden");
}

function initTelegram() {
  const app = tg();
  if (!app) return;
  try {
    app.ready();
    app.expand();
    if (typeof app.setHeaderColor === "function") app.setHeaderColor("#0b0e14");
    if (typeof app.setBackgroundColor === "function") app.setBackgroundColor("#0b0e14");
  } catch {
    /* старые версии WebApp — не критично */
  }
  const user = app.initDataUnsafe && app.initDataUnsafe.user;
  const name = user ? String(user.first_name || "").trim() : "";
  if (name) $("greet").textContent = `С Новым годом, ${name}! 🎄`;
}

function bindEvents() {
  $("checkBtn").addEventListener("click", checkToken);
  $("mintInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      checkToken();
    }
  });

  $("vipBtn").addEventListener("click", () => {
    showModal("VIP-раздел скоро", "Мгновенные сигналы, глубокие метрики и PnL-аудит — в планах. Спасибо за интерес!");
  });
  $("modalClose").addEventListener("click", hideModal);
  $("modal").addEventListener("click", (e) => {
    if (e.target === $("modal")) hideModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideModal();
  });

  const channelUrl = `https://t.me/${CONFIG.CHANNEL_USERNAME.replace(/^@/, "")}`;
  $("supportBtn").addEventListener("click", () => openTelegram(`https://t.me/${CONFIG.BOT_USERNAME}`));
  $("channelBtn").addEventListener("click", () => openTelegram(channelUrl));
  $("channelLink").addEventListener("click", (e) => {
    e.preventDefault();
    openTelegram(channelUrl);
  });

  $("card").addEventListener("click", (e) => {
    const btn = e.target && e.target.closest ? e.target.closest("[data-url]") : null;
    if (btn) openExternal(btn.getAttribute("data-url"));
  });
}

function init() {
  initTelegram();
  bindEvents();
  initSnow();
  initHist();
}

init();