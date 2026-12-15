import test from "node:test";
import assert from "node:assert/strict";
import { riskScore, RISK_MAX } from "../src/analysis/risk.mjs";

const good = {
  mcUsd: 85_000,
  liqUsd: 12_000,
  liqMcPct: 14.1,
  ageMin: 240,
  holders: 450,
  top10AdjustedPct: 18,
  bundlePct: 2,
  bundleWallets: 1,
  creatorPct: 0.5,
  organicPct: 72,
  sync: "HIGH",
  lpLockedPct: 95,
  mintAuthority: null,
  freezeAuthority: null,
};

const bad = {
  ...good,
  liqUsd: 4_000,
  liqMcPct: 4,
  ageMin: 25,
  holders: 90,
  top10AdjustedPct: 45,
  bundlePct: 15,
  bundleWallets: 6,
  creatorPct: 9,
  organicPct: 30,
  sync: "LOW",
  lpLockedPct: 10,
};

test("хороший токен → низкий риск и вердикт «покупать»", () => {
  const r = riskScore(good);
  assert.equal(r.level, "low");
  assert.ok(r.score <= 35, `score=${r.score}`);
  assert.equal(r.verdictCode, "buy");
  assert.equal(r.hardBlock, false);
  assert.ok(r.rugPct < 30, `rugPct=${r.rugPct}`);
  assert.equal(r.rugLevel, "низкий");
});

test("плохой токен → высокий риск, «не покупать», hard block из-за Sync LOW", () => {
  const r = riskScore(bad);
  assert.equal(r.level, "high");
  assert.ok(r.score > 60, `score=${r.score}`);
  assert.equal(r.verdictCode, "avoid");
  assert.equal(r.hardBlock, true);
  assert.ok(r.rugPct >= 60, `rugPct=${r.rugPct}`);
});

test("причины объяснимые: есть подписи, детали и баллы, отсортированы по вкладу", () => {
  const r = riskScore(bad);
  assert.ok(r.reasons.length >= 2 && r.reasons.length <= 4);
  for (const x of r.reasons) {
    assert.ok(x.label.length > 0);
    assert.ok(x.detail.length > 0);
    assert.ok(x.points > 0);
  }
  for (let i = 1; i < r.reasons.length; i++) assert.ok(r.reasons[i - 1].points >= r.reasons[i].points);
});

test("сумма всех факторов не превышает RISK_MAX и score ≤ 100", () => {
  const r = riskScore({ mintAuthority: "x", freezeAuthority: "y", sync: "LOW" });
  assert.equal(RISK_MAX, 135);
  const sum = r.all.reduce((s, x) => s + x.points, 0);
  assert.ok(sum <= RISK_MAX, `sum=${sum}`);
  assert.ok(r.score >= 0 && r.score <= 100);
});

test("нет данных → факторы помечаются unknown, а authorities дают hard block", () => {
  const r = riskScore({ mintAuthority: "AUTH" });
  assert.equal(r.hardBlock, true);
  assert.equal(r.verdictCode, "avoid");
  const unknown = r.all.filter((x) => !x.known).map((x) => x.label);
  assert.ok(unknown.includes("низкая ликвидность"));
  assert.ok(unknown.includes("концентрация топ-10"));
  assert.ok(unknown.includes("organic volume"));
});

test("score монотонно растёт при ухудшении факторов", () => {
  const a = riskScore({ ...good, bundlePct: 2 });
  const b = riskScore({ ...good, bundlePct: 12 });
  assert.ok(b.score > a.score);
  const c = riskScore({ ...good, organicPct: 30 });
  assert.ok(c.score > a.score);
});
