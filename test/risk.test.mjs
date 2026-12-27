import test from "node:test";
import assert from "node:assert/strict";
import { riskScore, RISK_MAX } from "../src/analysis/risk.mjs";

const good = {
  liqUsd: 40_000,
  liqMcPct: 14,
  ageMin: 300,
  holders: 1500,
  top10AdjustedPct: 10,
  bundlePct: 0.5,
  creatorPct: 0.2,
  organicPct: 80,
  sync: "HIGH",
  lpLockedPct: 95,
  mintAuthority: null,
  freezeAuthority: null,
  freshWalletsPct: 5,
  whalesHolding: 3,
  whalesSelling: 0,
  smartBuyers: 2,
  smartHolding: 2,
  smartSelling: 0,
  priceChange1h: 20,
};

const bad = {
  ...good,
  liqUsd: 4_000,
  liqMcPct: 3.5,
  ageMin: 20,
  holders: 90,
  top10AdjustedPct: 45,
  bundlePct: 15,
  creatorPct: 9,
  organicPct: 25,
  sync: "LOW",
  lpLockedPct: 10,
  freshWalletsPct: 70,
  whalesHolding: 1,
  whalesSelling: 3,
  smartBuyers: 1,
  smartHolding: 0,
  smartSelling: 1,
  priceChange1h: 400,
};

test("хороший токен → низкий риск (score ≤ 15), без hard block, вердикт-код buy", () => {
  const r = riskScore(good);
  assert.equal(r.level, "low");
  assert.ok(r.score <= 15, `score=${r.score}`);
  assert.equal(r.verdictCode, "buy");
  assert.equal(r.hardBlock, false);
  assert.ok(r.rugPct < 30, `rugPct=${r.rugPct}`);
  assert.equal(r.rugLevel, "низкий");
  assert.equal(r.levelRu, "низкий");
});

test("плохой токен → высокий риск (score > 55) + hard block из-за Sync LOW", () => {
  const r = riskScore(bad);
  assert.equal(r.level, "high");
  assert.ok(r.score > 55, `score=${r.score}`);
  assert.equal(r.verdictCode, "block");
  assert.equal(r.hardBlock, true);
  assert.ok(r.rugPct >= 60, `rugPct=${r.rugPct}`);
  assert.equal(r.rugLevel, "высокий");
});

test("плохой токен без Sync LOW → avoid по score (score > 65)", () => {
  const r = riskScore({ ...bad, sync: "HIGH" });
  assert.ok(r.score > 65, `score=${r.score}`);
  assert.equal(r.hardBlock, false);
  assert.equal(r.verdictCode, "avoid");
});

test("строгость: fresh 50% + bundle 12% + киты-продавцы поднимают риск выше 30 (elevated)", () => {
  const r = riskScore({ ...good, freshWalletsPct: 50, bundlePct: 12, whalesHolding: 1, whalesSelling: 2 });
  assert.ok(r.score > 30, `score=${r.score}`);
  assert.equal(r.level, "elevated");
  const labels = r.reasons.map((x) => x.label);
  assert.ok(labels.includes("свежие кошельки"));
  assert.ok(labels.includes("поток китов"));
});

test("причины объяснимые: подписи, детали, пояснения (note), баллы, сортировка по вкладу", () => {
  const r = riskScore(bad);
  assert.ok(r.reasons.length >= 2 && r.reasons.length <= 5);
  for (const x of r.reasons) {
    assert.ok(x.label.length > 0);
    assert.ok(x.detail.length > 0);
    assert.ok(x.note.length > 10, "у фактора должно быть пояснение для новичка");
    assert.ok(x.points > 0);
  }
  for (let i = 1; i < r.reasons.length; i++) assert.ok(r.reasons[i - 1].points >= r.reasons[i].points);
});

test("сумма всех факторов не превышает RISK_MAX и score ≤ 100", () => {
  const r = riskScore({ mintAuthority: "x", freezeAuthority: "y", sync: "LOW" });
  assert.equal(RISK_MAX, 218);
  const sum = r.all.reduce((s, x) => s + x.points, 0);
  assert.ok(sum <= RISK_MAX, `sum=${sum}`);
  assert.ok(r.score >= 0 && r.score <= 100);
});

test("нет данных → много unknown-факторов, authorities → hard block", () => {
  const r = riskScore({});
  const unknown = r.all.filter((x) => !x.known).map((x) => x.label);
  assert.ok(unknown.length >= 10, `unknown=${unknown.length}`);
  for (const label of ["низкая ликвидность", "концентрация топ-10", "organic volume", "свежие кошельки", "поток китов"]) {
    assert.ok(unknown.includes(label), `нет unknown для: ${label}`);
  }
  assert.equal(r.hardBlock, false);

  const auth = riskScore({ mintAuthority: "AUTH" });
  assert.equal(auth.hardBlock, true);
  assert.equal(auth.verdictCode, "block");
  assert.match(auth.verdict, /mint\/freeze/);
});

test("score монотонно растёт при ухудшении факторов и при параболе цены", () => {
  const base = riskScore(good);
  assert.ok(riskScore({ ...good, bundlePct: 12 }).score > base.score);
  assert.ok(riskScore({ ...good, organicPct: 25 }).score > base.score);
  assert.ok(riskScore({ ...good, freshWalletsPct: 50 }).score > base.score);
  assert.ok(riskScore({ ...good, priceChange1h: 400 }).score > base.score);
  assert.ok(riskScore({ ...good, smartSelling: 1 }).score > base.score);
});

test("сильные стороны (pros): «за что взяли» — смарт/KOL/киты держат, органика, распределение, LP", () => {
  const r = riskScore(good);
  const labels = r.pros.map((p) => p.label);
  assert.ok(r.pros.length >= 3, `pros=${r.pros.length}`);
  assert.ok(labels.includes("смарт-кошельки держат"), labels.join(","));
  assert.ok(labels.includes("честный объём"), labels.join(","));
  assert.ok(labels.includes("токены распределены"), labels.join(","));
  assert.ok(labels.includes("права отозваны, LP закрыт"), labels.join(","));
  assert.ok(labels.includes("соцсети и ончейн совпадают"), labels.join(","));
  for (const p of r.pros) {
    assert.ok(p.label.length > 0 && p.detail.length > 0);
    assert.ok(p.note.length > 10, "у сильной стороны тоже есть пояснение");
  }
  // у плохого токена плюсов почти нет (продажи китов/смарт → минус)
  const badPros = riskScore(bad).pros.map((p) => p.label);
  assert.ok(!badPros.includes("смарт-кошельки держат"));
  assert.ok(!badPros.includes("киты держат"));
  assert.ok(!badPros.includes("честный объём"));
  // пустые факты — плюсов нет (ничего не выдумываем)
  assert.equal(riskScore({}).pros.length, 0);
});
