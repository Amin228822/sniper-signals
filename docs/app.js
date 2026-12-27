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
}

init();