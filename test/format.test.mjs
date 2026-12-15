import test from "node:test";
import assert from "node:assert/strict";
import { formatSignal, fmtUsd, fmtAge, plural, esc } from "../src/analysis/format.mjs";
import { riskScore } from "../src/analysis/risk.mjs";

const MINT = "2qEHjDLDLbuBgRYvsxhc5D6uDWAivNFZGan56P1tpump";
const now = Date.UTC(2026, 0, 2, 12, 40, 0);

const facts = {
  mint: MINT,
  symbol: "TEST",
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
  kols: 1,
  watchers: 38,
  socialHeat: 85,
  onChainFlow: 60,
  sync: "HIGH",
  discover: true,
  lpLockedPct: 95,
  mintAuthority: null,
  freezeAuthority: null,
  sources: ["DexScreener", "pump.fun", "RugCheck"],
};

test("формат сообщения совпадает с макетом и содержит новые блоки", () => {
  const html = formatSignal(facts, riskScore(facts), { now });
  assert.match(html, /<b>ALERT: \$TEST \(SOL\)<\/b> · Discover ✓/);
  assert.match(html, /👁 38 наблюдают/);
  assert.match(html, /MC: \$85k \| Liq: \$12k \(Liq\/MC 14\.1%\) \| возраст: 4ч/);
  assert.match(html, /Холдеры: 450 \| Топ-10 \(Adjusted\): 18%/);
  assert.match(html, /Активность: 3 кита · 1 инфлюенсер зашли \| Organic 72%/);
  assert.match(html, /🔗 Sync: Social 85 \| On-chain 60 → <b>HIGH<\/b>/);
  assert.match(html, /AI Risk Score: <b>\d+\/100<\/b> \((low|medium|high)\)/);
  assert.match(html, /Причины: /);
  assert.match(html, /Риск рагпула: \d+% \(/);
  assert.match(html, /Bundle\/Cluster: 1 кошелёк \(2% supply\)/);
  assert.match(html, /Organic volume: 72%/);
  assert.match(html, /Вердикт: <b>/);
  assert.match(html, new RegExp(`<code>${MINT}</code>`));
  assert.match(html, /axiom\.trade\/meme\//);
  assert.match(html, /Данные: DexScreener · pump\.fun · RugCheck · 12:40 UTC/);
  assert.ok(html.length < 4096);
});

test("Discover показывается только когда флаг true; eye и Sync скрываются без данных", () => {
  const f = { ...facts, discover: false, watchers: null, sync: null, socialHeat: null, onChainFlow: null, whales: null, kols: null };
  const html = formatSignal(f, riskScore(f), { now });
  assert.ok(!html.includes("Discover"));
  assert.ok(!html.includes("👁"));
  assert.ok(!html.includes("Sync:"));
  assert.match(html, /Активность: n\/a зашли/);
  assert.match(html, /Bundle\/Cluster: 1 кошелёк/);
});

test("Sync LOW помечается предупреждением", () => {
  const f = { ...facts, socialHeat: 95, onChainFlow: 10, sync: "LOW" };
  const html = formatSignal(f, riskScore(f), { now });
  assert.match(html, /→ <b>LOW<\/b> ⚠️ соцсети шумят/);
});

test("экранирование HTML в символе и ИИ-тексте", () => {
  const html = formatSignal({ ...facts, symbol: "<b>x&y" }, riskScore(facts), { aiText: "a < b & c", now });
  assert.ok(!html.includes("<b>x&y"));
  assert.match(html, /\$&lt;b&gt;x&amp;y \(SOL\)/);
  assert.match(html, /Итог ИИ: a &lt; b &amp; c/);
});

test("вспомогательные форматтеры", () => {
  assert.equal(fmtUsd(85000), "$85k");
  assert.equal(fmtUsd(1_250_000), "$1.25M");
  assert.equal(fmtUsd(0), "n/a");
  assert.equal(fmtAge(45), "45м");
  assert.equal(fmtAge(90), "1.5ч");
  assert.equal(fmtAge(2880), "2д");
  assert.equal(plural(1, "кит", "кита", "китов"), "кит");
  assert.equal(plural(2, "кит", "кита", "китов"), "кита");
  assert.equal(plural(5, "кит", "кита", "китов"), "китов");
  assert.equal(plural(11, "кит", "кита", "китов"), "китов");
  assert.equal(esc("<a>"), "&lt;a&gt;");
});
