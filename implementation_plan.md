# Implementation Plan — sniper-signals (Telegram-канал сигналов pump.fun, бюджет 0 ₽)

## [Overview]

Бот-сканер новых токенов pump.fun, который публикует в Telegram-канал ~50 сигналов в сутки
(настраивается квотами) в формате макета пользователя: рынок (MC / Liq / Liq-MC / возраст),
холдеры и топ-10 (Adjusted), активность (киты + инфлюенсеры, organic volume), ИИ-анализ
(объяснимый AI Risk Score с причинами, риск рагпула, Bundle/Cluster, organic volume, вердикт).
Дополнительно по ТЗ: Social-Onchain Sync, Discover ✓ (Axiom), 👁 наблюдатели.

Все источники данных — бесплатные, без платных ключей: DexScreener, RugCheck, frontend-API
pump.fun (зеркала), GeckoTerminal, Solana JSON-RPC (Helius free или публичный), Telegram Bot API.
Опционально: бесплатный Gemini для одной фразы «Итог ИИ». Хостинг — GitHub Actions (публичный
репозиторий = без лимита минут), альтернатива — `src/run.mjs` на любом 24/7-хосте (Render free).

Главный принцип: **ничего не выдумывается**. Нет данных — `n/a`; нет обязательной метрики
(киты, холдеры, топ-10, MC, ликвидность, возраст) — сигнал не публикуется.

## [Types]

Проект — JS (ESM) без TypeScript, контракты описаны JSDoc-ом и в коде. Ключевые структуры:

```js
/** @typedef {{ user:string, side:"buy"|"sell", sol:number, tokens:number, at:number, sig:string|null, src:"pump"|"rpc" }} Trade */

/** @typedef {{ holders:number|null, top10AdjustedPct:number, top10RawPct:number, bundleWallets:number,
 *   bundlePct:number, graphInsiders:number, creator:string|null, creatorPct:number, lpLockedPct:number,
 *   marketLiquidityUsd:number, mintAuthority:string|null, freezeAuthority:string|null, score:number,
 *   risks:Array<{name:string,level:string,value:string,description:string,score:number}>,
 *   symbol:string|null, name:string|null }} RugFacts */

/** @typedef {{ mint:string, symbol:string, ageMin:number|null, mcUsd:number, liqUsd:number, liqMcPct:number|null,
 *   holders:number|null, top10AdjustedPct:number|null, bundleWallets:number|null, bundlePct:number|null,
 *   creatorPct:number|null, organicPct:number|null, whales:number|null, kols:number|null, watchers:number|null,
 *   socialHeat:number|null, onChainFlow:number|null, sync:"HIGH"|"MEDIUM"|"LOW"|null, discover:boolean,
 *   lpLockedPct:number|null, mintAuthority:string|null, freezeAuthority:string|null,
 *   vol:{m5:number}, sources:string[] }} TokenFacts */

/** @typedef {{ score:number, level:"low"|"medium"|"high", levelRu:string, verdict:string, verdictCode:"buy"|"risky"|"avoid",
 *   rugPct:number, rugLevel:string, reasons:Array<{label:string,detail:string,points:number}>, hardBlock:boolean }} RiskResult */

/** @typedef {{ v:number, tracked:Record<string,{mint:string,symbol:string,createdAt:number,firstSeenAt:number,evalBucket:number,evalCount:number,lastSkip:string,published?:boolean}>,
 *   published:Array<{mint:string,symbol:string,at:number,msgId:number|null}>, boosts:Record<string,{at:number,amount:number,total:number}>,
 *   day:{date:string,count:number}, hour:{ts:number,count:number}, lastPublishAt:number }} State */
```

## [Files]

Новый проект в `C:\Users\amin\.cline\data\workspaces\chat\sniper-signals\` (все файлы созданы):

- `package.json` — ESM, скрипты `scan`, `dry`, `diagnose`, `run`, `test`; зависимостей npm нет.
- `.env.example`, `.gitignore` — переменные окружения и исключения (`.env` не коммитить).
- `src/config.mjs` — `DEFAULTS` (пороги/квоты/окна), `loadSettings()`, `ENV`, `LINKS`, `WSOL_MINT`.
- `src/lib/http.mjs` — `fetchJson`, `fetchText`, `politeDelay` (пауза на хост), `chunk`, `num`, `clamp`, `round`.
- `src/providers/pumpfun.mjs` — зеркала frontend-API pump.fun с браузерными заголовками, `normalizeCoin`, `normalizePumpTrade`, `listRecentCoins`, `getCoin`, `getRawTrades`.
- `src/providers/dexscreener.mjs` — `getPairs` (батч до 30 адресов), `getTopBoosts`, `getLatestProfiles`, `pairFacts`.
- `src/providers/geckoterminal.mjs` — `getNewPools`, `getTrendingPools`.
- `src/providers/rugcheck.mjs` — `getReport` (кэш 10 мин), `getSummary`, `extractRug`, `topRisks`.
- `src/providers/rpc.mjs` — JSON-RPC (`getTokenSupply`, `countTokenAccounts`, `getSignaturesForAddress`, `getTransaction`, `getBalance`).
- `src/providers/trades.mjs` — `b58decode`, `parsePumpTradeTx`, `getTrades` (pump.fun → RPC-фолбэк).
- `src/providers/axiom.mjs` — опциональный Discover из Axiom (`AXIOM_DISCOVER_URL` + `AXIOM_COOKIE`), иначе `null`.
- `src/analysis/metrics.mjs` — `computeWatchers`, `computeWhales`, `computeOrganic`, `computeSocialHeat`, `computeOnChainFlow`, `syncLevel`.
- `src/analysis/risk.mjs` — `riskScore` (10 факторов, веса, причины, rug %, вердикт, hard block).
- `src/analysis/format.mjs` — `formatSignal` (HTML-макет сообщения), `fmtUsd`, `fmtAge`, `fmtPct`, `plural`, `esc`.
- `src/analysis/llm.mjs` — `aiVerdict` (Gemini free, опционально; ошибки → `null`).
- `src/facts.mjs` — `marketView`, `REQUIRED_FIELDS`, `dataQuality`.
- `src/state.mjs` — `loadState`, `saveState`, `refreshCounters`, `quotaCheck`, `markPublished`, `wasPublished`, `pruneState`.
- `src/telegram.mjs` — `tgApi`, `getMe`, `getChat`, `sendSignal`, `editSignal`.
- `src/pipeline.mjs` — `passesFilters`, `collectCandidates`, `pickDue`, `runScan` (с инъекцией `deps` для тестов).
- `src/scan.mjs` — CLI одного цикла (`--dry-run`); `src/run.mjs` — цикл 24/7 + `/health`; `src/diagnose.mjs` — проверка источников.
- `data/settings.json` — пороги, киты, квоты, окна оценки, лимиты сделок; `data/kol.json` и `data/discover.json` — ручные списки.
- `state/.gitkeep` — папка состояния (сам `state.json` создаётся и коммитится workflow).
- `.github/workflows/scan.yml` — cron `*/10 * * * *`, `workflow_dispatch` (scan/dry/diagnose), коммит состояния.
- `test/risk.test.mjs`, `test/format.test.mjs`, `test/parsers.test.mjs`, `test/pipeline.test.mjs` — 26 тестов.
- `README_RU.md` — пошаговая инструкция с нуля: где брать бесплатные ключи, настройка, FAQ.

## [Functions]

- `runScan({ dryRun, now, log, settings, send, deps, statePath })` — цикл: фиды → быстрый фильтр → глубокая проверка → `riskScore` → `formatSignal` → `sendSignal` → `markPublished`/`saveState`; возвращает отчёт (`feeds`, `due`, `survivors`, `deep`, `published`, `skipped`).
- `passesFilters(facts, risk, filters)` — все пороги (`filters.*`), `hardBlock`, `sync LOW`, `dataQuality`.
- `pickDue(state, cfg, now)` — выбор токенов по возрастным корзинам (`eval.bucketsMin`) без повторов.
- `collectCandidates({ state, now, log, report, d })` — pump.fun recent → GeckoTerminal new pools → DexScreener boosts/profiles.
- `riskScore(facts)` — сумма баллов 10 факторов (максимум 135) → 0..100; `reasons` (топ-4), `rugPct`, `rugLevel`, `verdict`, `hardBlock` (mint/freeze authority или Sync LOW).
- `formatSignal(facts, risk, { aiText, now })` — HTML-сообщение по макету (≤ 4096 символов).
- `extractRug(report)` — холдеры, топ-10 adjusted (исключение LP/пулов/программ), bundle (insider), creator %, LP locked, authorities, риски.
- `parsePumpTradeTx(tx)` — разбор инструкций pump.fun `buy`/`sell`/`buy_v2`/`sell_v2`, SOL из `preBalances/postBalances` (или из аргументов), время из `blockTime`.
- `getTrades(mint, { curve, pumpLimit, rpcLimit, now })` — `/trades/all` → RPC-фолбэк; `{ trades, src }`.
- `computeWatchers` / `computeWhales` / `computeOrganic` / `computeSocialHeat` / `computeOnChainFlow` / `syncLevel`.
- `quotaCheck(state, quota, now)` — `maxPerDay` / `maxPerHour` / `minGapMinutes`.

## [Classes]

Классов нет — ESM-модули и объекты состояния (как в остальных проектах пользователя).

## [Dependencies]

Новых npm-пакетов нет: только встроенные `node:fs`, `node:path`, `node:crypto`, `node:http`, `node:test`, `fetch`. Node ≥ 20.
Внешние бесплатные сервисы: Telegram Bot API, DexScreener, RugCheck, frontend-API pump.fun, GeckoTerminal, Solana RPC (Helius free / публичный), опционально Gemini free.

## [Testing]

- `node --test test/risk.test.mjs test/format.test.mjs test/parsers.test.mjs test/pipeline.test.mjs` — **26/26 pass**
  (скор риска и причины; HTML-макет и экранирование; extractRug; нормализация сделок; разбор инструкции pump.fun;
  base58; 👁/киты/KOL/organic/Social/Flow/Sync; marketView; dataQuality + passesFilters; полный цикл с фейками:
  публикация, дедуп, квота, отсутствие сделок → нет публикации, dry-run не отправляет).
- Живой цикл без сети: `node src/scan.mjs --dry-run` — переживает недоступность фидов
  (`feeds: fail: timeout`), `due=0`, состояние сохраняется, процесс завершается с кодом 0.
- На боевом хосте (GitHub Actions): `mode=diagnose` → `mode=dry` → `mode=scan`.

## [Implementation Order]

1. `config.mjs` + `lib/http.mjs` — настройки и HTTP-слой.
2. Провайдеры: `pumpfun`, `dexscreener`, `geckoterminal`, `rugcheck`, `rpc`, `trades`, `axiom`.
3. Анализ: `metrics`, `risk`, `format`, `llm`; `facts.mjs`; `state.mjs`; `telegram.mjs`.
4. `pipeline.mjs` + `scan.mjs` + `run.mjs` + `diagnose.mjs`.
5. `data/*`, `.github/workflows/scan.yml`, тесты, `README_RU.md`.
6. Проверки: `node --check`, `node --test` (26/26), dry-run без сети.

## [Риски и как закрыты]

| Риск | Мера |
|---|---|
| Нет сделок (Cloudflare/pump.fun) → нет китов | RPC-фолбэк по bonding curve; если и он недоступен — токен не публикуется (честно) |
| RugCheck не отдал `totalHolders` | фолбэк `getProgramAccounts` (Helius), иначе сигнал не публикуется |
| Axiom Discover / просмотры недоступны | Discover — ручной список или сессия; 👁 — активные кошельки (задокументировано) |
| X/Twitter API платный | Social Heat на измеримых прокси (boosts, комментарии, ссылки) |
| GitHub cron задержка / лимит минут | публичный репозиторий (без лимита), `concurrency`, состояние в репозитории |
| Раздувание state | `pruneState`: трекинг 12 ч, публикации 7 дней |
| Локальная сеть блокирует API | всё исполняется в Actions; локально — правка кода и тесты |


