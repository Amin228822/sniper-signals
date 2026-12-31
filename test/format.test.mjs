import test from "node:test";
import assert from "node:assert/strict";
import {
  formatSignal, formatLiveCard, formatResultCard, formatNarrative, formatDaySummary,
  fmtStage, fmtUsd, fmtAge, fmtPnl, plural, esc, caLine,
} from "../src/analysis/format.mjs";
import { riskScore } from "../src/analysis/risk.mjs";

const MINT = "2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump";
const now = Date.UTC(2026, 0, 2, 12, 40, 0);

const facts = {
  mint: MINT,
  symbol: "TEST",
  name: "Test Coin",
  mcUsd: 85_000,
  liqUsd: 12_000,
  liqMcPct: 14.1,
  ageMin: 240,
  holders: 450,
  top10AdjustedPct: 18,
  bundleWallets: 1,
  bundlePct: 2,
  creatorPct: 0.5,
  organicPct: 72,
  whales: 3,
  whalesHolding: 2,
  whalesSelling: 1,
  kols: 1,
  kolsHolding: 1,
  kolsSelling: 0,
  smartBuyers: 2,
  smartHolding: 2,
  smartSelling: 0,
  earlyHolders: 3,
  freshWalletsPct: 10,
  wallets: 14,
  tradesPerWallet: 1,
  topWalletSharePct: 27.9,
  watchers: 38,
  socialHeat: 85,
  onChainFlow: 60,
  sync: "HIGH",
  discover: true,
  lpLockedPct: 95,
  mintAuthority: null,
  freezeAuthority: null,
  migrated: false,
  vol: { m5: 5000 },
  txns: { buys5: 30, sells5: 10 },
  priceChange1h: 25,
  strong: true,
  strongReasons: ["KOL держат (1)", "organic 72%", "свежие кошельки 10%"],
  sources: ["DexScreener", "pump.fun", "RugCheck"],
};

test("сигнал v3: новые подписи, «Контракт (CA)», блок риска с пояснениями, без «Вердикт»", () => {
  const html = formatSignal(facts, riskScore(facts), { now });
  assert.match(html, /^🚨 <b>\$TEST<\/b> · Solana · 🟢 Bonding curve · Discover ✓/);
  assert.match(html, /💎 <b>СИЛЬНЫЙ СИГНАЛ<\/b> — KOL держат \(1\) · organic 72% · свежие кошельки 10%/);
  assert.match(html, /📊 <b>Рынок<\/b>/);
  assert.match(html, /• MC: <b>\$85k<\/b>/);
  assert.match(html, /• Ликвидность: \$12k · 14\.1% от MC/);
  assert.match(html, /• объём 5м: \$5k · сделки 5м: 30 покупок \/ 10 продаж/);
  assert.match(html, /• Возраст: 4ч/);
  assert.match(html, /👥 <b>Холдеры<\/b>/);
  assert.match(html, /• Всего: 450/);
  assert.match(html, /• Топ-10 держателей \(без пула\): 18%/);
  assert.match(html, /• Бандлы\/кластеры: 1 кошелёк \(2% supply\)/);
  assert.match(html, /🐋 <b>Активность<\/b>/);
  assert.match(html, /• Киты: 3 \(держат 2 · продают 1\)/);
  assert.match(html, /• Инфлюенсеры \(KOL\): 1 \(держат 1 · продают 0\)/);
  assert.match(html, /• Смарт-кошельки \(проверенные\): 2 \(держат 2 · продают 0\)/);
  assert.match(html, /• Ранние покупатели \(держат\): 3/);
  assert.match(html, /• Organic volume: 72%/);
  assert.match(html, /• кошельков 14 · сделок\/кошелёк 1 · топ-кошелёк 27\.9% объёма/);
  assert.match(html, /• Свежие кошельки \(новые, без истории\): 10%/);
  assert.match(html, /→ <b>HIGH<\/b> — всё честно/);
  assert.match(html, /• 👁 Наблюдают за 5 мин: 38/);
  assert.match(html, /🤖 <b>ИИ-анализ<\/b>/);
  assert.match(html, /<blockquote>AI Risk Score: <b>\d+\/100<\/b> · (низкий|умеренный|повышенный|высокий)/);
  assert.match(html, /Риск рагпула: \d+% · (низкий|средний|высокий)/);
  assert.match(html, /✅ Сильные стороны:\n• .+ — .+/);
  assert.match(html, /⚠️ Риски:\n• .+ — .+ \(\+\d+\): .+/);
  assert.ok(!html.includes("Вердикт"), "строки «Вердикт: покупать — да» быть не должно");
  assert.match(html, new RegExp(`📜 Контракт \\(CA\\): <code>${MINT}</code>`));
  assert.match(html, /axiom\.trade\/meme\//);
  assert.ok(!html.includes("Данные:"), "строки «Данные: …» в карточке больше нет");
  assert.match(html, /🆕 новый кол/);
  assert.ok(html.length < 4096, `длина ${html.length}`);
});

test("стадия токена и helper-ы", () => {
  const html = formatSignal({ ...facts, migrated: true }, riskScore(facts), { now });
  assert.match(html, /🔵 PumpSwap/);
  assert.equal(fmtStage(true), "🔵 PumpSwap — уже мигрировал");
  assert.equal(fmtStage(false), "🟢 Bonding curve — ещё не мигрировал");
  assert.equal(fmtUsd(85000), "$85k");
  assert.equal(fmtUsd(1_250_000), "$1.25M");
  assert.equal(fmtUsd(0), "n/a");
  assert.equal(fmtAge(45), "45м");
  assert.equal(fmtAge(90), "1.5ч");
  assert.equal(fmtAge(2880), "2д");
  assert.equal(fmtPnl(53), "+53%");
  assert.equal(fmtPnl(-12.3), "−12.3%");
  assert.equal(fmtPnl(0), "0%");
  assert.equal(fmtPnl(null), "n/a");
  assert.equal(plural(1, "кит", "кита", "китов"), "кит");
  assert.equal(plural(2, "кит", "кита", "китов"), "кита");
  assert.equal(plural(5, "кит", "кита", "китов"), "китов");
  assert.equal(plural(11, "кит", "кита", "китов"), "китов");
  assert.equal(esc("<a>"), "&lt;a&gt;");
  assert.match(caLine(MINT), /^📜 Контракт \(CA\): <code>/);
});

test("Discover/👁/Sync скрываются без данных; Sync LOW — предупреждение", () => {
  const f = { ...facts, discover: false, watchers: null, sync: null, socialHeat: null, onChainFlow: null, whales: null, whalesHolding: null, whalesSelling: null, kols: null, kolsHolding: null, kolsSelling: null, smartBuyers: null, smartHolding: null, smartSelling: null };
  const html = formatSignal(f, riskScore(f), { now });
  assert.ok(!html.includes("Discover"));
  assert.ok(!html.includes("👁"));
  assert.ok(!html.includes("Sync:"));
  assert.match(html, /• Киты: n\/a/);
  assert.match(html, /• Инфлюенсеры \(KOL\): n\/a/);
  assert.match(html, /• Бандлы\/кластеры: 1 кошелёк/);

  const low = formatSignal({ ...facts, socialHeat: 95, onChainFlow: 10, sync: "LOW" }, riskScore({ ...facts, sync: "LOW" }), { now });
  assert.match(low, /→ <b>LOW<\/b> ⚠️ соцсети шумят/);
});

test("экранирование HTML в символе и ИИ-тексте", () => {
  const html = formatSignal({ ...facts, symbol: "<b>x&y" }, riskScore(facts), { aiText: "a < b & c", now });
  assert.ok(!html.includes("<b>x&y"));
  assert.match(html, /🚨 <b>\$&lt;b&gt;x&amp;y<\/b> · Solana/);
  assert.match(html, /💬 Итог ИИ: a &lt; b &amp; c/);
});

test("живая карточка: вход/сейчас, PNL, максимум и риск «на сейчас»", () => {
  const rec = {
    mint: MINT, symbol: "LOOM", kind: "signal", migrated: true,
    entryMc: 30_000, entryPrice: 0.00003, lastMc: 40_000, peakMc: 59_000,
    maxPnlPct: 96.7, lastPnlPct: 33.3, at: now - 40 * 60_000,
    meta: { holders: 1530, top10AdjustedPct: 27.2, organicPct: 43, freshWalletsPct: 0, whales: 4, whalesHolding: 3, whalesSelling: 1, kols: 0, smartBuyers: 25 },
  };
  const html = formatLiveCard(rec, { risk: riskScore(facts), now });
  assert.match(html, /^🚨 <b>\$LOOM<\/b> · Solana · 🔵 PumpSwap/);
  assert.match(html, /живая карточка · обновляется каждые 3–4 минуты/);
  assert.match(html, /💰 Вход: MC \$30k → сейчас: MC \$40k/);
  assert.match(html, /📈 PNL сейчас: <b>\+33\.3%<\/b> · максимум: <b>\+96\.7%<\/b> \(MC \$59k\)/);
  assert.match(html, /⏱ В сделке: 40м/);
  assert.match(html, /👥 холдеры 1530 · топ-10 27\.2% · organic 43% · свежие 0%/);
  assert.match(html, /🐋 киты 4 \(3 держат · 1 продают\) · KOL 0 · смарт 25/);
  assert.match(html, /🤖 <b>ИИ-анализ сейчас<\/b>/);
  assert.match(html, /<blockquote>AI Risk Score: <b>\d+\/100<\/b>/);
  assert.match(html, new RegExp(`📜 Контракт \\(CA\\): <code>${MINT}</code>`));
  assert.ok(html.length < 4096);
});

test("ИТОГ: PNL на выходе со знаком, причина выхода, без «не дотянула»", () => {
  const mas = {
    mint: MINT, symbol: "MAS", kind: "signal", migrated: false,
    entryMc: 54_000, exitMc: 3_600, peakMc: 56_000, maxPnlPct: 3.7, lastPnlPct: -93.3,
    exitPnlPct: -93.3, exitReason: "trail", exitNote: "откат от пика −35%",
    at: now - 50 * 60_000, closedAt: now,
    meta: { holders: 3377, top10AdjustedPct: 10, organicPct: 62, freshWalletsPct: 0 },
  };
  const html = formatResultCard(mas, { now });
  assert.match(html, /^🔻 <b>ИТОГ: \$MAS<\/b> · PNL <b>−93\.3%<\/b>/);
  assert.match(html, /• Вход: MC \$54k/);
  assert.match(html, /• Выход: MC \$4k → PNL <b>−93\.3%<\/b>/);
  assert.match(html, /• Причина выхода: откат от пика −35%/);
  assert.match(html, /• Максимум в сделке: MC \$56k \(\+3\.7%\)/);
  assert.match(html, /• В сделке: 50м/);
  assert.match(html, new RegExp(`📜 Контракт \\(CA\\): <code>${MINT}</code>`));
  assert.ok(!html.includes("не дотянула"));
  assert.ok(!html.includes("порог"));

  const sollc = { ...mas, symbol: "SOLLC", exitPnlPct: 29, exitReason: "time", exitNote: "по времени 50м" };
  assert.match(formatResultCard(sollc, { now }), /^✅ <b>ИТОГ: \$SOLLC<\/b> · PNL <b>\+29%<\/b>/);

  const narr = { ...mas, symbol: "NAR", kind: "narrative", keyword: "AI", exitPnlPct: 12, exitReason: "time", exitNote: "по времени 50м" };
  const nHtml = formatResultCard(narr, { now });
  assert.match(nHtml, /^❗ <b>NARRATIVE KOL \| ИТОГ: \$NAR<\/b> · PNL <b>\+12%<\/b>/);
  assert.match(nHtml, /🔥 Тема: «AI»/);
});

test("NARRATIVE KOL: особая карточка, лента темы, соседи по нарративу, полные блоки", () => {
  const rec = {
    mint: MINT, symbol: "TEST", name: "Test Coin", keyword: "AI", narrativeCount: 4, entryMc: 85_000, migrated: false,
    factsSnapshot: facts, meta: {},
    peers: [{ mint: "M2", symbol: "AAA", mcUsd: 120_000 }, { mint: "M3", symbol: "BBB", mcUsd: 40_000 }],
  };
  const html = formatNarrative(rec, { risk: riskScore(facts), count: 4, now });
  assert.match(html, /^🎯 <b>NARRATIVE KOL · ГОРЯЧАЯ ТЕМА<\/b>\n❗ <b>\$TEST — Test Coin<\/b> · Solana/);
  assert.match(html, /🐦 <b>Лента темы «AI»<\/b>: \$AAA · \$BBB/);
  assert.match(html, /🔥 Тема «AI»: 4 токенов с этим словом в трендах\/бустах/);
  assert.match(html, /Сейчас в теме «AI» на радаре:\n• \$AAA — MC \$120k\n• \$BBB — MC \$40k/);
  assert.match(html, /NARRATIVE KOL — отдельный пост по нарративу/);
  assert.match(html, /📊 <b>Рынок<\/b>/);
  assert.match(html, /👥 <b>Холдеры<\/b>/);
  assert.match(html, /🐋 <b>Активность<\/b>/);
  assert.match(html, /🤖 <b>ИИ-анализ<\/b>/);
  assert.match(html, new RegExp(`📜 Контракт \\(CA\\): <code>${MINT}</code>`));
  assert.ok(!html.includes("Данные:"));
  assert.ok(html.length < 4096);
});

test("ИТОГИ ДНЯ: exit-PNL, лучший/худший, симуляция 1 SOL, без «сканирование продолжается»", () => {
  const stats = {
    date: "2026-12-17", total: 3, wins: 2, losses: 1, winrate: 67,
    best: { symbol: "GCAT", exitPnlPct: 273.6 }, worst: { symbol: "MAS", exitPnlPct: -93.3 },
    narrativeCount: 1, startSol: 1, balanceSol: 0.5, balancePct: -50, compoundPct: -50, pnlSum: 420, xs: 0.5,
  };
  const html = formatDaySummary(stats, { now });
  assert.match(html, /^📊 <b>ИТОГИ ДНЯ · 2026-12-17 \(UTC\)<\/b>/);
  assert.match(html, /Сигналов: <b>3<\/b> · NARRATIVE KOL: <b>1<\/b>/);
  assert.match(html, /🟢 в плюсе: 2 · 🔴 в минусе: 1/);
  assert.match(html, /🎯 Винрейт: <b>67%<\/b>/);
  assert.match(html, /🏆 Лучший: \$GCAT \+273\.6%/);
  assert.match(html, /💀 Худший: \$MAS −93\.3%/);
  // ОБЩИЙ PNL = тот же компаунд, что и «1 SOL → …» (без пояснений в скобках)
  assert.match(html, /📈 <b>ОБЩИЙ PNL<\/b> за день: <b>−50%<\/b>/);
  assert.ok(!html.includes("лучшая точка графика до ИТОГА"), "пояснение в скобках убрано");
  assert.match(html, /<b>1 SOL → 0\.5 SOL \(−50%\) · 🚀 ×0\.5<\/b>/);
  assert.ok(!html.includes("сканирование продолжается"));
  // даже если нарративов не было — строка про них остаётся
  const noNarr = formatDaySummary({ ...stats, narrativeCount: 0 }, { now });
  assert.match(noNarr, /NARRATIVE KOL: <b>0<\/b>/);
  const empty = formatDaySummary({ date: "2026-12-17", total: 0, wins: 0, losses: 0, winrate: 0, startSol: 1, balanceSol: 1, balancePct: 0 });
  assert.match(empty, /Сделок за день не было — баланс без изменений: 1 SOL/);
});
