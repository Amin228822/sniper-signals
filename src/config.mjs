/**
 * Настройки проекта: data/settings.json + переменные окружения.
 *
 * Все ключи API — бесплатные (см. README_RU.md):
 *   • Telegram Bot API — @BotFather, бесплатно навсегда;
 *   • Helius — бесплатный тариф (1M кредитов/мес), необязателен (есть публичный RPC);
 *   • Gemini API — бесплатный тариф, необязателен (нужен только для «ИИ-фразы»).
 * DexScreener, RugCheck, pump.fun frontend API, GeckoTerminal — без ключей.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Дефолты: data/settings.json может переопределить любые поля. */
export const DEFAULTS = {
  filters: {
    minAgeMin: 15,
    maxAgeHours: 10,
    // Только ранние токены: $17k…$60k; пока токен на bonding curve (не мигрировал) —
    // допускается до maxMcCurveUsd (миграция у pump.fun происходит около $65–70k).
    minMcUsd: 17_000,
    maxMcUsd: 60_000,
    maxMcCurveUsd: 100_000,
    minLiqUsd: 4_000,
    minLiqMcPct: 4,
    minHolders: 70,
    maxTop10AdjustedPct: 45,
    maxBundlePct: 12,
    minOrganicPct: 30,
    minVolumeM5Usd: 150,
    maxRiskScore: 65,
    // «Живой» график, а не боты/свежие кошельки (см. computeTraderProfile / freshWalletShare)
    minWallets: 12,
    maxTradesPerWallet: 4.5,
    maxTopWalletSharePct: 30,
    maxFreshWalletsPct: 35,
    freshWalletSamples: 6,
    freshWalletHours: 24,
    minSmartMoney: 2,
    minKols: 1, // применяется только если data/kol.json не пуст
    minSmartBuyers: 0, // проверенные смарт-кошельки (state.smart ∪ kol) — порог включаем по замеру
    earlyMinutes: 5,
  },
  whales: { tradeSol: 1.0, positionSol: 3.0, windowMin: 60 },
  watchers: { windowMin: 5 },
  quota: { maxPerHour: 5, maxPerDay: 55, minGapMinutes: 3 },
  eval: {
    bucketsMin: [15, 45, 90, 180, 360, 480],
    maxDeepPerRun: 10,
    maxDuePerRun: 60,
    trackHours: 12,
  },
  trades: { pumpLimit: 200, rpcLimit: 30 },
  // Живые карточки → выход → ИТОГ (PNL на выходе) → ИТОГИ ДНЯ UTC — см. src/tracker.mjs
  results: {
    holdMinMinutes: 30, // раньше не выходим
    holdBaseMinutes: 50, // обычное время удержания (если в плюсе)
    holdExtendedMinutes: 180, // максимум, если монета растёт (maxPnl ≥ extendMinPnlPct) или сидит в минусе до −30%
    extendMinPnlPct: 30,
    trailingStopFromPeakPct: 35, // откат от пика → выход
    crashOneCyclePct: 30, // обвал за один цикл → выход
    stopLossPct: 30, // в минус закрываем только на −30% и глубже (решение ИИ)
    keepActivePnlPct: 100, // пик ≥ +100% → старый кол не закрывается новым, растёт до обвала
    aiExitRiskScore: 60, // ИИ-риск «на сейчас» ≥ порога → выходим с причиной
    dayStartSol: 1, // симуляция итогов дня: старт 1 SOL
  },
  // «TWITTER NARRATIVE»: одно слово в тикерах сразу у нескольких горячих токенов
  narrative: {
    enabled: true,
    minTokens: 3, // сколько разных токенов должны нести одно слово
    cooldownHours: 6, // не чаще одного срочного поста по одному нарративу
  },
};

function isObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

export function deepMerge(base, over) {
  if (!isObject(base)) return over === undefined ? base : over;
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!isObject(over)) return out;
  for (const [k, v] of Object.entries(over)) {
    out[k] = isObject(v) && isObject(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out;
}

export function readJson(rel, fallback) {
  try {
    return JSON.parse(readFileSync(path.join(ROOT, rel), "utf8"));
  } catch {
    return fallback;
  }
}

export function loadSettings(overrides = null) {
  const file = readJson("data/settings.json", {});
  const merged = deepMerge(DEFAULTS, file);
  return overrides ? deepMerge(merged, overrides) : merged;
}

const env = process.env;
const heliusKey = String(env.HELIUS_API_KEY || "").trim();

export const ENV = {
  telegramToken: String(env.TELEGRAM_BOT_TOKEN || "").trim(),
  telegramChatId: String(env.TELEGRAM_CHAT_ID || "").trim(),
  heliusKey,
  rpcUrl:
    String(env.SOLANA_RPC_URL || "").trim() ||
    (heliusKey ? `https://mainnet.helius-rpc.com/?api-key=${heliusKey}` : "https://api.mainnet-beta.solana.com"),
  geminiKey: String(env.GEMINI_API_KEY || "").trim(),
  dryRun: /^(1|true|yes)$/i.test(String(env.DRY_RUN || "")),
  statePath: String(env.STATE_PATH || "").trim() || path.join(ROOT, "state", "state.json"),
  scanIntervalMin: Math.max(1, Number(env.SCAN_INTERVAL_MIN || 10)),
  /** Как часто обновлять живые карточки/выходы между полными сканами (минуты). */
  trackIntervalMin: Math.max(1, Number(env.TRACK_INTERVAL_MIN || 3.5)),
  port: Math.max(1, Number(env.PORT || 8790)),
  /** Режим loop (GitHub Actions): сколько минут работать, затем выйти. 0 = бесконечно (24/7 на хосте). */
  maxRuntimeMin: Math.max(0, Number(env.MAX_RUNTIME_MIN || 0)),
  /** В loop-режиме коммитить state/ после каждого цикла (чтобы прогресс не терялся). */
  loopCommitState: /^(1|true|yes)$/i.test(String(env.LOOP_COMMIT_STATE || "")),
};

export const LINKS = {
  axiom: (mint) => `https://axiom.trade/meme/${mint}`,
  pumpfun: (mint) => `https://pump.fun/coin/${mint}`,
  dexscreener: (mint) => `https://dexscreener.com/solana/${mint}`,
  rugcheck: (mint) => `https://rugcheck.xyz/tokens/${mint}`,
};

export const WSOL_MINT = "So11111111111111111111111111111111111111112";
