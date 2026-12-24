/**
 * Необязательная «ИИ-фраза» через бесплатный тариф Google AI Studio (Gemini).
 * Ключ: https://aistudio.google.com -> Get API key (без карты).
 * Если ключа нет или запрос не удался — возвращается null, сообщение уходит
 * с обычным вердиктом модели (riskScore). Никаких платных вызовов.
 */
import { ENV } from "../config.mjs";
import { fetchJson, round } from "../lib/http.mjs";

const MODEL = "gemini-2.0-flash";

export async function aiVerdict(facts, risk, { key = ENV.geminiKey, timeoutMs = 12_000 } = {}) {
  if (!key) return null;
  const compact = {
    symbol: facts.symbol,
    mcUsd: Math.round(facts.mcUsd || 0),
    liqUsd: Math.round(facts.liqUsd || 0),
    liqMcPct: facts.liqMcPct != null ? round(facts.liqMcPct, 1) : null,
    ageMin: facts.ageMin != null ? Math.round(facts.ageMin) : null,
    holders: facts.holders ?? null,
    top10AdjustedPct: facts.top10AdjustedPct ?? null,
    bundlePct: facts.bundlePct ?? null,
    bundleWallets: facts.bundleWallets ?? null,
    creatorPct: facts.creatorPct ?? null,
    organicPct: facts.organicPct ?? null,
    whales: facts.whales ?? null,
    kols: facts.kols ?? null,
    sync: facts.sync ?? null,
    socialHeat: facts.socialHeat ?? null,
    onChainFlow: facts.onChainFlow ?? null,
    riskScore: risk.score,
    riskLevel: risk.level,
    rugPct: risk.rugPct,
    verdict: risk.verdict,
  };
  const prompt =
    "Ты — трейдер-аналитик pump.fun. По фактам ниже напиши 1–2 коротких предложения на русском: " +
    "стоит ли покупать и какой главный риск. Без воды и обещаний, не выдумывай чисел, которых нет. " +
    "Факты: " + JSON.stringify(compact);

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await fetchJson(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 140 },
      }),
      timeoutMs,
      retries: 0,
    });
    const text = (res?.candidates?.[0]?.content?.parts || [])
      .map((p) => p?.text || "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    return text ? text.slice(0, 300) : null;
  } catch {
    return null;
  }
}
