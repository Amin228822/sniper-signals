/**
 * Один цикл сканирования: кандидаты → быстрый фильтр → глубокая проверка →
 * объяснимый риск-скор → публикация в Telegram → обновление состояния.
 *
 * Все источники бесплатные (см. README_RU.md). Если источник молчит — метрика
 * остаётся null, и токен НЕ публикуется, если без этой метрики нельзя честно
 * описать рынок (см. REQUIRED_FIELDS в facts.mjs).
 */
import { ENV, loadSettings, WSOL_MINT } from "./config.mjs";
import { num, round } from "./lib/http.mjs";
import * as State from "./state.mjs";
import * as Pump from "./providers/pumpfun.mjs";
import * as Dex from "./providers/dexscreener.mjs";
import * as Gecko from "./providers/geckoterminal.mjs";
import * as Rug from "./providers/rugcheck.mjs";
import * as Rpc from "./providers/rpc.mjs";
import { getTrades } from "./providers/trades.mjs";
import { discoverSetFromAxiom } from "./providers/axiom.mjs";
import { marketView, dataQuality } from "./facts.mjs";
import { loadKol, loadDiscover } from "./datafiles.mjs";
import {
  computeWatchers,
  computeWhales,
  computeOrganic,
  computeSocialHeat,
  computeOnChainFlow,
  syncLevel,
  computeTraderProfile,
} from "./analysis/metrics.mjs";
import { riskScore } from "./analysis/risk.mjs";
import { formatSignal, formatNarrative } from "./analysis/format.mjs";
import { aiVerdict } from "./analysis/llm.mjs";
import { sendSignal, editSignal, deleteMessage } from "./telegram.mjs";
import { freshWalletShare } from "./providers/rpc.mjs";
import { findHotNarrative, hasKeyword } from "./analysis/narrative.mjs";
import * as Tracker from "./tracker.mjs";

const defaultLog = (...a) => console.log(...a);

/**
 * Финальные фильтры публикации. Возвращает { ok, fail[] }.
 * Чистая функция — покрыта тестом.
 */
/**
 * Зависимости трекера (используются и в полном цикле, и в «только трекер» — частые тики).
 * pairFor отдаёт свежий MC/цену/ликвидность/импульс по минту (батч DexScreener на 1 минт).
 */
export function makeTrackDeps(d, deps = {}) {
  return {
    pairFor: async (mint) => {
      const map = await d.dex.getPairs([mint]);
      const pf = d.dex.pairFacts(map.get(mint));
      return pf ? { mcUsd: pf.mcUsd, priceUsd: pf.priceUsd, liqUsd: pf.liqUsd, priceChange1h: pf.priceChange?.h1 ?? null } : null;
    },
    edit: deps.edit || ((msgId, html) => editSignal(ENV.telegramChatId, msgId, html)),
    del: deps.del || ((msgId) => deleteMessage(ENV.telegramChatId, msgId)),
    send: deps.send || sendSignal,
  };
}

/**
 * Только трекер (без сканирования фидов): обновить живые карточки, посчитать ИИ-выход,
 * закрыть сделки. Вызывается из run.mjs каждые TRACK_INTERVAL_MIN минут (3–4 мин),
 * чтобы карточка в канале была свежей, а полный скан при этом идёт раз в 10 минут.
 */
export async function runTrackOnly({ now = Date.now(), log = defaultLog, settings = null, deps = {} } = {}) {
  const cfg = settings || loadSettings();
  const state = State.loadState(ENV.statePath);
  const d = { dex: Dex, ...deps };
  const trackDeps = makeTrackDeps(d, deps);
  const tr = await Tracker.trackCycle({ state, cfg, now, d: trackDeps, log });
  State.saveState(state, ENV.statePath);
  return tr;
}

export function passesFilters(f, risk, fl) {
  const fail = [];
  if (f.ageMin == null) fail.push("возраст неизвестен");
  else if (f.ageMin < fl.minAgeMin) fail.push(`возраст ${round(f.ageMin, 1)}м < ${fl.minAgeMin}м`);
  else if (f.ageMin > fl.maxAgeHours * 60) fail.push(`возраст > ${fl.maxAgeHours}ч`);
  if (!(f.mcUsd >= fl.minMcUsd)) fail.push(`MC ${Math.round(f.mcUsd || 0)} < ${fl.minMcUsd}`);
  // Только ранние токены: либо ещё на bonding curve (не мигрировал), либо MC ≤ maxMcUsd.
  if (f.migrated && f.mcUsd > fl.maxMcUsd) fail.push(`MC ${Math.round(f.mcUsd)} > ${fl.maxMcUsd} (уже мигрировал)`);
  if (!f.migrated && num(fl.maxMcCurveUsd) > 0 && f.mcUsd > num(fl.maxMcCurveUsd)) {
    fail.push(`MC ${Math.round(f.mcUsd)} > ${fl.maxMcCurveUsd} (кривая)`);
  }
  if (!(f.liqUsd >= fl.minLiqUsd)) fail.push(`Liq ${Math.round(f.liqUsd || 0)} < ${fl.minLiqUsd}`);
  if (f.liqMcPct == null || f.liqMcPct < fl.minLiqMcPct) fail.push(`Liq/MC ${round(f.liqMcPct ?? 0, 1)}% < ${fl.minLiqMcPct}%`);
  if (f.holders == null || f.holders < fl.minHolders) fail.push(`холдеры ${f.holders ?? "n/a"} < ${fl.minHolders}`);
  if (f.top10AdjustedPct == null || f.top10AdjustedPct > fl.maxTop10AdjustedPct) fail.push(`топ-10 ${f.top10AdjustedPct ?? "n/a"}% > ${fl.maxTop10AdjustedPct}%`);
  if (f.bundlePct != null && f.bundlePct > fl.maxBundlePct) fail.push(`bundle ${f.bundlePct}% > ${fl.maxBundlePct}%`);
  if (f.organicPct != null && f.organicPct < fl.minOrganicPct) fail.push(`organic ${f.organicPct}% < ${fl.minOrganicPct}%`);
  // «Живой» график, а не боты/свежие кошельки (проверки работают, когда метрика посчитана)
  if (f.wallets != null && fl.minWallets && f.wallets < fl.minWallets) fail.push(`кошельков ${f.wallets} < ${fl.minWallets}`);
  if (f.tradesPerWallet != null && fl.maxTradesPerWallet && f.tradesPerWallet > fl.maxTradesPerWallet) {
    fail.push(`сделок/кошелёк ${f.tradesPerWallet} > ${fl.maxTradesPerWallet}`);
  }
  if (f.topWalletSharePct != null && fl.maxTopWalletSharePct && f.topWalletSharePct > fl.maxTopWalletSharePct) {
    fail.push(`топ-кошелёк ${f.topWalletSharePct}% > ${fl.maxTopWalletSharePct}%`);
  }
  if (f.freshWalletsPct != null && fl.maxFreshWalletsPct && f.freshWalletsPct > fl.maxFreshWalletsPct) {
    fail.push(`fresh wallets ${f.freshWalletsPct}% > ${fl.maxFreshWalletsPct}%`);
  }
  if (f.earlyHolders != null && fl.minSmartMoney && f.earlyHolders < fl.minSmartMoney) {
    fail.push(`смарт-кошельков ${f.earlyHolders} < ${fl.minSmartMoney}`);
  }
  if (f.kolListSize > 0 && fl.minKols && (f.kols ?? 0) < fl.minKols) fail.push(`инфлюенсеров ${f.kols ?? 0} < ${fl.minKols}`);
  if (f.smartBuyers != null && fl.minSmartBuyers && f.smartBuyers < fl.minSmartBuyers) {
    fail.push(`проверенных смарт-кошельков ${f.smartBuyers} < ${fl.minSmartBuyers}`);
  }
  if (f.whales == null) fail.push("нет данных о сделках (киты)");
  else if (f.whales < 1) fail.push("киты не зашли");
  if (f.vol?.m5 == null || num(f.vol.m5) < fl.minVolumeM5Usd) fail.push(`vol5m ${Math.round(num(f.vol?.m5))} < ${fl.minVolumeM5Usd}`);
  if (risk.hardBlock) fail.push(`hard block: ${risk.verdict}`);
  if (f.sync === "LOW") fail.push("sync LOW (шум без денег)");
  if (risk.score > fl.maxRiskScore) fail.push(`risk ${risk.score} > ${fl.maxRiskScore}`);
  const q = dataQuality(f);
  if (!q.ok) fail.push(`нет данных: ${q.missing.join(", ")}`);
  return { ok: fail.length === 0, fail };
}

function buildSources({ pair, coin, rug, tradesSrc, holdersFallback }) {
  const out = [];
  if (pair) out.push("DexScreener");
  if (coin) out.push("pump.fun");
  if (rug) out.push("RugCheck");
  if (tradesSrc === "gecko") out.push("GeckoTerminal");
  if (tradesSrc === "rpc" || holdersFallback) out.push("on-chain");
  return out;
}

/** Собрать кандидатов из всех бесплатных фидов. */
async function collectCandidates({ state, now, log, report, d }) {
  const cands = new Map();
  const hotMints = new Set(); // токены из трендов/бустов/профилей — «горячие» для нарративов
  const add = (mint, extra = {}) => {
    const m = String(mint || "").trim();
    if (m.length < 32 || m.length > 44 || m.startsWith("So111111")) return;
    cands.set(m, { mint: m, ...(cands.get(m) || {}), ...extra });
  };

  try {
    const list = await d.pump.listRecentCoins(50);
    for (const c of list) add(c.mint, { symbol: c.symbol, name: c.name, createdAt: c.createdMs });
    report.feeds.pumpfun = list.length;
  } catch (e) {
    report.feeds.pumpfun = `fail: ${String(e.message).slice(0, 60)}`;
    log("[feed] pump.fun:", e.message);
  }

  // Только pump.fun-экосистема: bonding curve (pumpfun) и PumpSwap (pumpswap)
  const pumpOnly = (p) => !p.dex || Dex.isPumpDex(p.dex);

  try {
    const pools = await d.gecko.getNewPools();
    const pumpPools = pools.filter(pumpOnly);
    for (const p of pumpPools) add(p.mint, { createdAt: p.createdAt, pool: p.pool || null, ...(p.symbol ? { symbol: p.symbol } : {}), ...(p.name ? { name: p.name } : {}) });
    report.feeds.gecko = `${pumpPools.length}/${pools.length}`;
  } catch (e) {
    report.feeds.gecko = `fail: ${String(e.message).slice(0, 60)}`;
  }

  // Трендовые пулы — добираем активные токены, если свежие не прошли фильтры
  try {
    const hot = ((await d.gecko.getTrendingPools?.("5m")) || []).filter(pumpOnly);
    for (const p of hot) {
      add(p.mint, { createdAt: p.createdAt, pool: p.pool || null, ...(p.symbol ? { symbol: p.symbol } : {}), ...(p.name ? { name: p.name } : {}) });
      hotMints.add(p.mint);
    }
    report.feeds.trending = hot.length;
  } catch (e) {
    report.feeds.trending = `fail: ${String(e.message).slice(0, 60)}`;
  }

  let boosts = [];
  try {
    boosts = await d.dex.getTopBoosts();
    let n = 0;
    for (const b of boosts) {
      if (String(b.chainId || "").toLowerCase() !== "solana") continue;
      add(b.tokenAddress);
      hotMints.add(b.tokenAddress);
      state.boosts[b.tokenAddress] = { at: now, amount: num(b.amount), total: num(b.totalAmount) };
      n++;
    }
    report.feeds.boosts = n;
  } catch (e) {
    report.feeds.boosts = `fail: ${String(e.message).slice(0, 60)}`;
  }

  try {
    const profs = await d.dex.getLatestProfiles();
    let n = 0;
    for (const p of profs) {
      if (String(p.chainId || "").toLowerCase() !== "solana") continue;
      add(p.tokenAddress);
      hotMints.add(p.tokenAddress);
      n++;
    }
    report.feeds.profiles = n;
  } catch (e) {
    report.feeds.profiles = `fail: ${String(e.message).slice(0, 60)}`;
  }

  return { cands, hotMints };
}

/** Кого проверять в этом запуске (по возрастным «корзинам»). */
function pickDue(state, cfg, now) {
  const buckets = cfg.eval.bucketsMin;
  const due = [];
  for (const t of Object.values(state.tracked)) {
    if (t.published || State.wasPublished(state, t.mint)) continue;
    const born = num(t.createdAt) || num(t.firstSeenAt);
    const ageMin = (now - born) / 60_000;
    if (ageMin > cfg.filters.maxAgeHours * 60) continue;
    let bi = -1;
    for (let i = 0; i < buckets.length; i++) if (ageMin >= buckets[i]) bi = i;
    if (bi < 0) continue;
    if (Number(t.evalBucket ?? -1) >= bi) continue;
    due.push({ t, bi, ageMin });
  }
  // сначала те, кого ещё ни разу не проверяли, среди них — самые свежие
  due.sort((a, b) => (a.t.evalCount || 0) - (b.t.evalCount || 0) || a.ageMin - b.ageMin);
  return due;
}

/** Был ли этот минт уже опубликован (сигнал/нарратив) за последние `hours` часов (защита от дублей). */
function postedRecently(state, mint, now, hours = 24) {
  const ttl = hours * 3_600_000;
  if ((state.signals || []).some((s) => s.mint === mint && s.at && now - Number(s.at) < ttl)) return true;
  return State.wasPublished(state, mint);
}

/**
 * Главная функция: один полный цикл.
 * @param {{dryRun?:boolean, now?:number, log?:Function, settings?:object, send?:Function}} [opts]
 */
export async function runScan(opts = {}) {
  const { dryRun = ENV.dryRun, now = Date.now(), log = defaultLog, send = null } = opts;
  const statePath = opts.statePath || ENV.statePath;
  const cfg = opts.settings || loadSettings();
  /** Зависимости (в тестах подменяются фейками, в бою — реальные провайдеры). */
  const d = {
    pump: Pump,
    dex: Dex,
    gecko: Gecko,
    rug: Rug,
    rpc: Rpc,
    trades: getTrades,
    axiom: discoverSetFromAxiom,
    ai: aiVerdict,
    send: send || sendSignal,
    freshWallets: freshWalletShare,
    ...(opts.deps || {}),
  };
  const sendFn = opts.send || (opts.deps && opts.deps.send) || null;
  if (!dryRun && !sendFn && (!ENV.telegramToken || !ENV.telegramChatId)) {
    throw new Error("TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID не заданы. Для проверки запусти с DRY_RUN=1.");
  }

  const state = State.loadState(statePath);
  State.refreshCounters(state, now);
  const report = { at: new Date(now).toISOString(), dryRun: Boolean(dryRun), feeds: {}, due: 0, survivors: 0, deep: 0, published: [], skipped: [], tracker: null, narrative: null };

  /** Зависимости трекера: правка/удаление сообщений и свежая цена по минту. */
  const trackDeps = makeTrackDeps(d, { ...(opts.deps || {}), send: d.send });

  // 0. Трекер: живые карточки (текущий MC/PNL/максимум), итоги дня UTC (в dry-run не трогаем Telegram)
  if (!dryRun) {
    try {
      const tr = await Tracker.trackCycle({ state, cfg, now, d: trackDeps, log });
      report.tracker = tr;
      if (tr.edited || tr.closed || tr.deleted || tr.summary) {
        log(
          `[track] edited=${tr.edited} closed=${tr.closed} deleted=${tr.deleted}${
            tr.summary ? ` summary=${tr.summary.date} total=${tr.summary.total} winrate=${tr.summary.winrate}% pnl=${tr.summary.pnlSum}%` : ""
          }`
        );
      }
    } catch (e) {
      log(`[track] ошибка: ${e.message}`);
    }
  }

  const kol = loadKol();
  const manualDiscover = loadDiscover();
  const axiomSet = await d.axiom().catch(() => null);
  const discover = axiomSet ? new Set([...manualDiscover, ...axiomSet]) : manualDiscover;

  // 1. Кандидаты
  const { cands, hotMints } = await collectCandidates({ state, now, log, report, d });
  for (const [mint, c] of cands) {
    const prev = state.tracked[mint];
    if (!prev) {
      state.tracked[mint] = {
        mint,
        symbol: c.symbol || "",
        name: c.name || "",
        createdAt: c.createdAt || 0,
        pool: c.pool || null,
        firstSeenAt: now,
        evalBucket: -1,
        lastEvalAt: 0,
        evalCount: 0,
        lastSkip: "",
      };
    } else {
      if (c.createdAt && !prev.createdAt) prev.createdAt = c.createdAt;
      if (c.pool && !prev.pool) prev.pool = c.pool;
      if (c.symbol && !prev.symbol) prev.symbol = c.symbol;
      if (c.name && !prev.name) prev.name = c.name;
    }
  }

  // 2. Быстрый фильтр по батчу DexScreener
  const due = pickDue(state, cfg, now);
  report.due = due.length;
  const dueSel = due.slice(0, cfg.eval.maxDuePerRun);
  let solUsd = 0;
  try {
    const solPair = await d.dex.getPairs([WSOL_MINT]);
    solUsd = d.dex.pairFacts(solPair.get(WSOL_MINT))?.priceUsd || 0;
  } catch {
    /* без цены SOL ликвидность кривой не посчитать — остальное работает */
  }
  const pairs = dueSel.length ? await d.dex.getPairs(dueSel.map((it) => it.t.mint)) : new Map();

  const survivors = [];
  const lightSkipStats = {};
  for (const item of dueSel) {
    const { t, bi } = item;
    t.evalBucket = bi;
    t.lastEvalAt = now;
    t.evalCount = Number(t.evalCount || 0) + 1;
    const pair = d.dex.pairFacts(pairs.get(t.mint));
    if (pair?.symbol && !t.symbol) t.symbol = pair.symbol;
    if (pair?.name && !t.name) t.name = pair.name;
    const m = marketView({ pair, pumpCoin: null, solUsd, firstSeenAt: t.firstSeenAt, now });
    const migrated = Dex.isMigrated({ dexId: pair?.dexId });
    const skip = [];
    if (pair?.dexId && !Dex.isPumpDex(pair.dexId)) skip.push(`не pump.fun (${pair.dexId})`);
    if (m.ageMin == null || m.ageMin < cfg.filters.minAgeMin || m.ageMin > cfg.filters.maxAgeHours * 60) skip.push("возраст");
    if (!(m.mcUsd >= cfg.filters.minMcUsd)) skip.push("MC<min");
    else if (migrated && m.mcUsd > cfg.filters.maxMcUsd) skip.push("MC>max");
    else if (!migrated && num(cfg.filters.maxMcCurveUsd) > 0 && m.mcUsd > num(cfg.filters.maxMcCurveUsd)) skip.push("MC>curve");
    if (!(m.liqUsd >= cfg.filters.minLiqUsd)) skip.push("Liq");
    if (m.liqMcPct == null || m.liqMcPct < cfg.filters.minLiqMcPct) skip.push("Liq/MC");
    if (!(num(m.vol?.m5) >= cfg.filters.minVolumeM5Usd)) skip.push("vol5m");
    if (skip.length) {
      t.lastSkip = `light: ${skip.join(", ")}`;
      for (const k of skip) lightSkipStats[k] = (lightSkipStats[k] || 0) + 1;
      continue;
    }
    survivors.push({ t, pair, m, migrated, dexId: String(pair?.dexId || "").toLowerCase() });
  }
  report.survivors = survivors.length;
  // сначала токены на bonding curve (по ним гарантированно работает RPC-разбор сделок), потом по объёму
  survivors.sort((a, b) => (a.dexId === "pumpfun" ? 0 : 1) - (b.dexId === "pumpfun" ? 0 : 1) || num(b.m.vol?.m5) - num(a.m.vol?.m5));

  // 2.5. «Горячий нарратив»: одно слово в тикерах сразу у нескольких токенов,
  // причём часть из них — в трендах/бустах. Это тема, которая разгоняется сейчас.
  let hotNarrative = null;
  if (cfg.narrative?.enabled) {
    const pool = Object.values(state.tracked)
      .filter((t) => t.symbol || t.name)
      .map((t) => ({ mint: t.mint, symbol: t.symbol, name: t.name, hot: hotMints.has(t.mint) }));
    const found = findHotNarrative(pool, { minTokens: num(cfg.narrative.minTokens) || 3 });
    if (found) {
      const hotIn = pool.filter((p) => p.hot && found.mints.includes(p.mint)).length;
      if (hotIn > 0) hotNarrative = { ...found, hotCount: hotIn };
    }
    report.narrative = hotNarrative ? { keyword: hotNarrative.keyword, count: hotNarrative.count, hot: hotNarrative.hotCount } : null;
  }

  // 3. Глубокая проверка + публикация
  const deepFailStats = {};
  for (const s of survivors.slice(0, cfg.eval.maxDeepPerRun)) {
    const mint = s.t.mint;
    if (!dryRun) {
      const q = State.quotaCheck(state, cfg.quota, now);
      if (!q.ok) {
        report.skipped.push({ mint, why: `quota: ${q.reason}` });
        log(`[quota] ${q.reason} — стоп до следующего запуска`);
        break;
      }
    }

    const coin = await d.pump.getCoin(mint);
    const market = marketView({ pair: s.pair, pumpCoin: coin, solUsd, firstSeenAt: s.t.firstSeenAt, now });
    // Стадия токена: миграция = пара на PumpSwap (или complete=true от pump.fun)
    const migrated = Dex.isMigrated({ dexId: s.pair?.dexId, complete: coin?.complete }) || Boolean(s.migrated);

    let rug = null;
    try {
      rug = d.rug.extractRug(await d.rug.getReport(mint));
    } catch (e) {
      log(`[rugcheck] ${mint.slice(0, 6)}…: ${e.message}`);
    }

    let holders = rug?.holders ?? null;
    let holdersFallback = false;
    if (holders == null) {
      holders = await d.rpc.countTokenAccounts(mint);
      holdersFallback = holders != null;
    }

    // Адрес пула: из состояния (GeckoTerminal new_pools) или из пары DexScreener
    // (у pump.fun-токенов это bonding curve, у Raydium — адрес AMM; оба подходят для GeckoTerminal и RPC)
    const poolHint = s.t.pool || s.pair?.pairAddress || null;
    const tradesRes = await d.trades(mint, {
      curve: coin?.bondingCurve || poolHint,
      pool: poolHint,
      solUsd,
      pumpLimit: cfg.trades.pumpLimit,
      rpcLimit: cfg.trades.rpcLimit,
      now,
    });
    const trades = tradesRes.trades;

    const creator = coin?.creator || rug?.creator || null;
    const watchers = computeWatchers(trades, { windowMin: cfg.watchers.windowMin, now });
    const whalesInfo = computeWhales(trades, {
      kol,
      smart: new Set(Object.keys(state.smart || {})),
      tradeSol: cfg.whales.tradeSol,
      positionSol: cfg.whales.positionSol,
      windowMin: cfg.whales.windowMin,
      now,
      creator,
    });
    const organicPct = computeOrganic(trades, { creator, windowMin: cfg.whales.windowMin, now });
    // «Живой» график или боты: профиль кошельков + доля свежих кошельков (RPC, выборка покупателей)
    const profile = computeTraderProfile(trades, {
      windowMin: cfg.whales.windowMin,
      now,
      creator,
      tokenCreatedAt: market.createdAt,
      earlyMin: num(cfg.filters.earlyMinutes) || 5,
    });
    let freshInfo = null;
    if (profile?.topBuyers?.length && typeof d.freshWallets === "function") {
      freshInfo = await d.freshWallets(profile.topBuyers, {
        now,
        freshHours: num(cfg.filters.freshWalletHours) || 24,
        maxWallets: num(cfg.filters.freshWalletSamples) || 6,
      });
    }

    const boostRec = state.boosts[mint];
    const boostsTotal = boostRec ? num(boostRec.total ?? boostRec.amount) : (s.pair?.boosts?.total ?? null);
    const social = computeSocialHeat({ boostsTotal, replies: coin?.replies ?? null, links: market.socialLinks });
    const flow = computeOnChainFlow({ market, watchers });
    const syncInfo = syncLevel(social.socialHeat, flow.onChainFlow);

    const facts = {
      mint,
      symbol: market.symbol || s.t.symbol || "",
      name: market.name || s.t.name || "",
      migrated,
      ageMin: market.ageMin,
      mcUsd: market.mcUsd,
      liqUsd: market.liqUsd,
      liqMcPct: market.liqMcPct,
      priceUsd: market.priceUsd,
      vol: market.vol,
      txns: market.txns,
      holders,
      top10AdjustedPct: rug?.top10AdjustedPct ?? null,
      top10RawPct: rug?.top10RawPct ?? null,
      bundleWallets: rug ? (rug.bundleWallets || rug.graphInsiders || 0) : null,
      bundlePct: rug ? rug.bundlePct : null,
      creatorPct: rug?.creatorPct ?? null,
      lpLockedPct: rug?.lpLockedPct ?? null,
      mintAuthority: rug?.mintAuthority ?? null,
      freezeAuthority: rug?.freezeAuthority ?? null,
      whales: whalesInfo.whales,
      whalesHolding: whalesInfo.whalesHolding ?? null,
      whalesSelling: whalesInfo.whalesSelling ?? null,
      kols: whalesInfo.kols,
      kolsHolding: whalesInfo.kolsHolding ?? null,
      kolsSelling: whalesInfo.kolsSelling ?? null,
      smartBuyers: whalesInfo.smartBuyers ?? null,
      smartHolding: whalesInfo.smartHolding ?? null,
      smartSelling: whalesInfo.smartSelling ?? null,
      priceChange1h: s.pair?.priceChange?.h1 ?? null,
      organicPct,
      wallets: profile?.wallets ?? null,
      tradesPerWallet: profile?.tradesPerWallet ?? null,
      topWalletSharePct: profile?.topWalletSharePct ?? null,
      earlyHolders: profile?.earlyHolders ?? null,
      freshWalletsPct: freshInfo?.pct ?? null,
      kolListSize: kol.size,
      smartListSize: Object.keys(state.smart || {}).length,
      watchers: watchers.watchers,
      uniqueBuyers5m: watchers.uniqueBuyers,
      socialHeat: social.socialHeat,
      onChainFlow: flow.onChainFlow,
      sync: syncInfo.sync,
      discover: discover.has(mint),
      replies: coin?.replies ?? null,
      boostsTotal,
      tradesSrc: tradesRes.src,
      sources: buildSources({ pair: Boolean(s.pair), coin: Boolean(coin), rug: Boolean(rug), tradesSrc: tradesRes.src, holdersFallback }),
    };

    const risk = riskScore(facts);
    // «Хороший токен»: смарт-мани/инфлюенсеры покупают и держат + чистый ончейн → особый баннер в сообщении
    const strongReasons = [];
    if ((facts.kolsHolding ?? 0) >= 1) strongReasons.push(`KOL держат (${facts.kolsHolding})`);
    if ((facts.smartHolding ?? 0) >= 1) strongReasons.push(`смарт-кошельки держат (${facts.smartHolding})`);
    if ((facts.organicPct ?? 0) >= 60) strongReasons.push(`organic ${Math.round(facts.organicPct)}%`);
    if (facts.freshWalletsPct != null && facts.freshWalletsPct <= 15) strongReasons.push(`свежие кошельки ${facts.freshWalletsPct}%`);
    if (risk.score <= 30) strongReasons.push(`риск ${risk.score}/100`);
    facts.strong = strongReasons.length >= 3 && ((facts.kolsHolding ?? 0) >= 1 || (facts.smartHolding ?? 0) >= 1);
    facts.strongReasons = strongReasons;
    const verdict = passesFilters(facts, risk, cfg.filters);
    report.deep += 1;
    log(
      `[deep] $${facts.symbol || mint.slice(0, 6)} risk=${risk.score} trades=${tradesRes.src}:${Array.isArray(trades) ? trades.length : 0} diag=${JSON.stringify(tradesRes.diag || {})} ${verdict.ok ? "→ PASS" : "→ " + verdict.fail.join("; ")}`
    );
    s.t.lastSkip = verdict.ok ? "" : verdict.fail.join("; ");
    if (!verdict.ok) {
      for (const f of verdict.fail) {
        const key = String(f).replace(/[\d.,%<>$]+/g, "#").slice(0, 34);
        deepFailStats[key] = (deepFailStats[key] || 0) + 1;
      }
      report.skipped.push({ mint, symbol: facts.symbol, why: verdict.fail });
      continue;
    }

    // Один минт — одно сообщение: если токен уже выходил за сутки, пропускаем (защита от дублей)
    if (postedRecently(state, mint, now, 24)) {
      s.t.lastSkip = "dedupe: уже публиковали за 24ч";
      report.skipped.push({ mint, symbol: facts.symbol, why: "dedupe" });
      log(`[dedupe] $${facts.symbol || mint.slice(0, 6)} уже был — пропускаю`);
      continue;
    }

    const aiText = await d.ai(facts, risk).catch(() => null);

    // Горячий нарратив → пост NARRATIVE KOL (заменяет обычный сигнал, не добавляется к нему)
    let narrKeyword = null;
    let narrCount = 0;
    if (cfg.narrative?.enabled && hotNarrative && hasKeyword({ symbol: facts.symbol, name: facts.name }, hotNarrative.keyword)) {
      const lastAt = num(state.narratives?.[hotNarrative.keyword]);
      const cooldownMs = (num(cfg.narrative.cooldownHours) || 6) * 3_600_000;
      if (!lastAt || now - lastAt >= cooldownMs) {
        narrKeyword = hotNarrative.keyword;
        narrCount = hotNarrative.hotCount || hotNarrative.count;
      }
    }
    const kind = narrKeyword ? "narrative" : "signal";

    // Соседи по теме для NARRATIVE KOL: тикеры + MC (батч DexScreener, один запрос)
    let peers = [];
    if (kind === "narrative" && hotNarrative) {
      try {
        const sib = (hotNarrative.mints || []).filter((m) => m && m !== mint).slice(0, 12);
        if (sib.length) {
          const map = await d.dex.getPairs(sib);
          for (const m of sib) {
            const pf = d.dex.pairFacts(map.get(m));
            const t = state.tracked[m] || {};
            const sym = pf?.symbol || t.symbol || "";
            if (!sym) continue;
            peers.push({ mint: m, symbol: sym, mcUsd: Math.round(num(pf?.mcUsd) || 0) });
          }
          peers.sort((a, b) => num(b.mcUsd) - num(a.mcUsd));
          peers = peers.slice(0, 6);
        }
      } catch {
        /* без соседей пост всё равно уйдёт */
      }
    }

    // Запись для трекера: вход по текущему MC, мета для живых карточек и итогов дня
    const recBase = {
      mint,
      symbol: facts.symbol,
      name: facts.name,
      migrated,
      pool: s.t.pool || s.pair?.pairAddress || null,
      keyword: narrKeyword,
      narrativeCount: narrCount,
      peers,
      entryMc: Math.round(num(facts.mcUsd) || 0),
      entryPrice: num(facts.priceUsd) || 0,
      factsSnapshot: facts,
      meta: {
        holders,
        top10AdjustedPct: facts.top10AdjustedPct,
        organicPct,
        whales: facts.whales,
        whalesHolding: facts.whalesHolding,
        whalesSelling: facts.whalesSelling,
        kols: facts.kols,
        kolsHolding: facts.kolsHolding,
        kolsSelling: facts.kolsSelling,
        smartBuyers: facts.smartBuyers,
        smartHolding: facts.smartHolding,
        smartSelling: facts.smartSelling,
        smartWallets: facts.earlyHolders,
        freshWalletsPct: facts.freshWalletsPct,
        riskScore: risk.score,
        riskLevel: risk.levelRu,
        watchers: facts.watchers,
        earlyWallets: profile?.earlyWallets || [],
      },
    };

    const html = kind === "narrative"
      ? formatNarrative({ ...recBase }, { risk, count: narrCount, now })
      : formatSignal(facts, risk, { aiText, now });

    if (dryRun) {
      log(`\n----- DRY RUN: $${facts.symbol} (${kind}) -----\n${html.replace(/<[^>]+>/g, "")}\n----- /DRY RUN -----`);
      report.published.push({ mint, symbol: facts.symbol, dryRun: true, kind });
      continue;
    }

    try {
      // Прошлый активный того же типа закрывается: его карточка удаляется, публикуется ИТОГ
      // (старый ИТОГ при этом удаляется) — в канале один ИТОГ + активные карточки.
      // Прошлые активные карточки закрываются (кроме выросших ≥ +100% — их держим дальше):
      // закрытые удаляются и дают ИТОГ (старый ИТОГ при этом удаляется).
      const slotOut = {};
      await Tracker.prepareSlot({ state, now, cfg, d: trackDeps, log, out: slotOut });
      if (slotOut.kept) log(`[track] оставлены расти: ${slotOut.kept}`);
      const msg = await d.send(html);
      Tracker.registerSignal({ state, now, rec: { ...recBase, kind, msgId: msg?.message_id ?? null } });
      State.markPublished(state, { mint, symbol: facts.symbol, msgId: msg?.message_id ?? null }, now);
      if (narrKeyword) {
        state.narratives = state.narratives || {};
        state.narratives[narrKeyword] = now;
      }
      s.t.published = true;
      report.published.push({ mint, symbol: facts.symbol, kind, msgId: msg?.message_id ?? null });
      log(`[published] $${facts.symbol} kind=${kind}${narrKeyword ? ` keyword=${narrKeyword} hot=${narrCount}` : ""} risk=${risk.score} msg=${msg?.message_id ?? "?"}`);
    } catch (e) {
      report.skipped.push({ mint, symbol: facts.symbol, why: `telegram: ${e.message}` });
      log(`[telegram] ${e.message}`);
    }
  }

  State.pruneState(state, { trackHours: cfg.eval.trackHours, now });
  State.saveState(state, statePath);
  log(
    `[scan] candidates=${cands.size} due=${report.due} survivors=${report.survivors} deep=${report.deep} published=${report.published.length} light=${JSON.stringify(lightSkipStats)} deepFail=${JSON.stringify(deepFailStats)}`
  );
  return report;
}


