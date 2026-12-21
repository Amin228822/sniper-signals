import test from "node:test";
import assert from "node:assert/strict";
import { formatSignal, fmtStage, fmtUsd, fmtAge, plural, esc } from "../src/analysis/format.mjs";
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
  migrated: false,
  vol: { m5: 5000 },
  txns: { buys5: 30, sells5: 10 },
  sources: ["DexScreener", "pump.fun", "RugCheck"],
};

test("формат сообщения: читаемые блоки (шапка, рынок, холдеры, активность, ИИ, ссылки)", () => {
  const html = formatSignal(facts, riskScore(facts), { now });
  assert.match(html, /^🚨 <b>\$TEST<\/b> · Solana · Discover ✓/);
  assert.match(html, /🟢 Bonding curve — ещё не мигрировал/);
  assert.match(html, /📊 <b>Рынок<\/b>/);
  assert.match(html, /• MC: <b>\$85k<\/b>/);
  assert.match(html, /• Ликвидность: \$12k · 14\.1% от MC/);
  assert.match(html, /• объём 5м: \$5k · сделки 5м: 30🟢 \/ 10🔴/);
  assert.match(html, /• Возраст: 4ч/);
  assert.match(html, /👥 <b>Холдеры<\/b>/);
  assert.match(html, /• Всего: 450/);
  assert.match(html, /• Топ-10 \(Adjusted\): 18%/);
  assert.match(html, /• Bundle\/Cluster: 1 кошелёк \(2% supply\)/);
  assert.match(html, /🐋 <b>Активность<\/b>/);
  assert.match(html, /• Киты: 3 · инфлюенсеры: 1/);
  assert.match(html, /• Organic volume: 72%/);
  assert.match(html, /• Sync: Social 85 · On-chain 60 → <b>HIGH<\/b>/);
  assert.match(html, /• 👁 Наблюдают за 5 мин: 38/);
  assert.match(html, /🤖 <b>ИИ-анализ<\/b>/);
  assert.match(html, /<blockquote>AI Risk Score: <b>\d+\/100<\/b> · (низкий|средний|высокий)/);
  assert.match(html, /Риск рагпула: \d+% · (низкий|средний|высокий)/);
  assert.match(html, /Причины:\n• .+ — .+ \(\+\d+\)/);
  assert.match(html, /Вердикт: <b>покупать — да<\/b><\/blockquote>/);
  assert.match(html, new RegExp(`<code>${MINT}</code>`));
  assert.match(html, /axiom\.trade\/meme\//);
  assert.match(html, /<i>Данные: DexScreener · pump\.fun · RugCheck · 12:40 UTC<\/i>/);
  assert.ok(html.length < 4096);
});

test("стадия токена: bonding curve или PumpSwap", () => {
  const html = formatSignal({ ...facts, migrated: true }, riskScore(facts), { now });
  assert.match(html, /🔵 PumpSwap — уже мигрировал/);
  assert.equal(fmtStage(true), "🔵 PumpSwap — уже мигрировал");
  assert.equal(fmtStage(false), "🟢 Bonding curve — ещё не мигрировал");
});

test("Discover показывается только когда флаг true; eye и Sync скрываются без данных", () => {
  const f = { ...facts, discover: false, watchers: null, sync: null, socialHeat: null, onChainFlow: null, whales: null, kols: null };
  const html = formatSignal(f, riskScore(f), { now });
  assert.ok(!html.includes("Discover"));
  assert.ok(!html.includes("👁"));
  assert.ok(!html.includes("Sync:"));
  assert.match(html, /• Киты: n\/a · инфлюенсеры: n\/a/);
  assert.match(html, /• Bundle\/Cluster: 1 кошелёк/);
});

test("Sync LOW помечается предупреждением", () => {
  const f = { ...facts, socialHeat: 95, onChainFlow: 10, sync: "LOW" };
  const html = formatSignal(f, riskScore(f), { now });
  assert.match(html, /→ <b>LOW<\/b> ⚠️ соцсети шумят/);
});

test("экранирование HTML в символе и ИИ-тексте", () => {
  const html = formatSignal({ ...facts, symbol: "<b>x&y" }, riskScore(facts), { aiText: "a < b & c", now });
  assert.ok(!html.includes("<b>x&y"));
  assert.match(html, /🚨 <b>\$&lt;b&gt;x&amp;y<\/b> · Solana/);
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
