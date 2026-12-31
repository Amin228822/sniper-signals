/**
 * Состояние бота (state/state.json): что уже видели, что опубликовали, квоты.
 * Файл лежит в репозитории и коммитится workflow'ом — так состояние живёт между
 * запусками GitHub Actions (и на любом другом хосте тоже).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ENV } from "./config.mjs";

const EMPTY = () => ({
  v: 1,
  tracked: {}, // mint -> { mint, symbol, name, createdAt, firstSeenAt, evalBucket, lastEvalAt, evalCount, lastSkip }
  published: [], // [{ mint, symbol, at, msgId }]
  boosts: {}, // mint -> { at, amount }
  day: { date: "", count: 0 },
  hour: { ts: 0, count: 0 },
  lastPublishAt: 0,
  signals: [], // активные/закрытые сигналы: вход по MC, максимум, PNL, id сообщений (см. src/tracker.mjs)
  daySummary: { date: "", at: 0 }, // за какой день UTC уже подведены итоги
  smart: {}, // самообучение: wallet -> { hits, at } — ранние покупатели токенов, давших ≥ +100%
  narratives: {}, // keyword -> at (когда последний раз постили «срочный нарратив»)
});

export function todayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function loadState(file = ENV.statePath) {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const base = { ...EMPTY(), ...raw, tracked: raw.tracked || {}, boosts: raw.boosts || {}, published: Array.isArray(raw.published) ? raw.published : [] };
    if (!Array.isArray(base.signals)) base.signals = [];
    if (!base.daySummary || typeof base.daySummary !== "object") base.daySummary = { date: "", at: 0 };
    if (!base.smart || typeof base.smart !== "object") base.smart = {};
    if (!base.narratives || typeof base.narratives !== "object") base.narratives = {};
    return base;
  } catch {
    return EMPTY();
  }
}

export function saveState(state, file = ENV.statePath) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 1), "utf8");
  renameSync(tmp, file);
}

/** Обновить дневной/часовой счётчики под текущее время. */
export function refreshCounters(state, now = Date.now()) {
  const key = todayKey(now);
  if (!state.day || state.day.date !== key) state.day = { date: key, count: 0 };
  if (!state.hour || now - Number(state.hour.ts || 0) > 3_600_000) state.hour = { ts: now, count: 0 };
  return state;
}

/**
 * Можно ли публиковать ещё один сигнал с учётом квот.
 * @returns {{ok:boolean, reason?:string}}
 */
export function quotaCheck(state, quota, now = Date.now()) {
  refreshCounters(state, now);
  if (Number(state.day.count) >= Number(quota.maxPerDay)) return { ok: false, reason: `дневная квота ${quota.maxPerDay}` };
  if (Number(state.hour.count) >= Number(quota.maxPerHour)) return { ok: false, reason: `часовая квота ${quota.maxPerHour}` };
  const gapMs = Number(quota.minGapMinutes || 0) * 60_000;
  if (gapMs > 0 && now - Number(state.lastPublishAt || 0) < gapMs) return { ok: false, reason: `пауза ${quota.minGapMinutes} мин между сигналами` };
  return { ok: true };
}

export function markPublished(state, rec, now = Date.now()) {
  refreshCounters(state, now);
  state.day.count += 1;
  state.hour.count += 1;
  state.lastPublishAt = now;
  state.published.unshift({ mint: rec.mint, symbol: rec.symbol || "", at: now, msgId: rec.msgId || null });
  if (state.published.length > 400) state.published.length = 400;
}

export function wasPublished(state, mint) {
  return state.published.some((p) => p.mint === mint);
}

/** Удалить старое из состояния, чтобы файл не пух. */
export function pruneState(state, { trackHours = 12, now = Date.now() } = {}) {
  const ttl = trackHours * 3_600_000;
  for (const [mint, t] of Object.entries(state.tracked)) {
    const born = Number(t.createdAt || t.firstSeenAt || 0);
    if (born && now - born > ttl) delete state.tracked[mint];
  }
  for (const [mint, b] of Object.entries(state.boosts)) {
    if (now - Number(b.at || 0) > ttl) delete state.boosts[mint];
  }
  state.published = state.published.filter((p) => now - Number(p.at || 0) < 7 * 86_400_000);
  // история сигналов: активные не трогаем, закрытые старше 14 дней — удаляем
  if (Array.isArray(state.signals)) {
    state.signals = state.signals.filter((s) => s.status === "active" || now - Number(s.at || 0) < 14 * 86_400_000);
    // У закрытых сделок снапшот фактов больше не нужен (это самый тяжёлый кусок), а ряд MC
    // прореживаем — state.json должен оставаться компактным.
    for (const s of state.signals) {
      if (s.status === "active") continue;
      if (s.factsSnapshot) delete s.factsSnapshot;
      if (Array.isArray(s.series) && s.series.length > 90) s.series = s.series.filter((_, i) => i % 2 === 0);
    }
  }
  // «смарт-кошельки» и нарративы: забываем то, что не подтверждалось 30 дней
  for (const [w, rec] of Object.entries(state.smart || {})) {
    if (now - Number(rec?.at || 0) > 30 * 86_400_000) delete state.smart[w];
  }
  for (const [k, at] of Object.entries(state.narratives || {})) {
    if (now - Number(at || 0) > 7 * 86_400_000) delete state.narratives[k];
  }
  return state;
}
