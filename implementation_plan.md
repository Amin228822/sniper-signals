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

## [Обновление после боевого запуска (17.12.2026)]

Развёрнуто без участия пользователя: репозиторий `Amin228822/sniper-signals` (публичный),
секреты `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID=@Onchain_radar_alerts` (бот @chain_radarr_bot — админ канала),
работу ведут GitHub Actions (локальная сеть в Китае режет api.telegram.org, pump.fun, solana RPC).

Что выяснилось на живых данных и что изменено в коде:

- **frontend-API pump.fun из Actions недоступен** (`/coins` → 404/403/530, `/trades/all/{mint}` → 400).
  → Кандидаты: GeckoTerminal `new_pools` (2 стр.) + `trending_pools` (только dex `pumpfun`/`pumpswap`) + DexScreener boosts/profiles.
- **Сделки**: добавлен 2-й источник — GeckoTerminal `/networks/solana/pools/{pool}/trades` (`normalizeGeckoTrade`,
  SOL = volume_in_usd / цена SOL). Цепочка: pump.fun `/trades/all` → GeckoTerminal → RPC-разбор `buy`/`sell` по bonding curve.
  Адрес пула берётся из `state.tracked[mint].pool` (Gecko `new_pools`) или `pairAddress` DexScreener.
- **GeckoTerminal 429** (лимит 30 запр/мин на IP, у Actions IP общий): `http.mjs` ждёт `Retry-After`/бэкофф на 429;
  число запросов к Gecko сокращено (2 стр. new_pools, 1 стр. trending).
- **Light-фильтр (`passesFilters`/`pickDue`)**: порядок `due` — сначала неоценивавшиеся, затем самые свежие;
  лимиты `maxDuePerRun 60`, `maxDeepPerRun 10`. Пороги в `data/settings.json` ослаблены под ~50 сигналов/сутки
  (MC ≥ $20k, Liq ≥ $4k, Liq/MC ≥ 4%, холдеры ≥ 70, топ-10 ≤ 45%, органици ≥ 25%, risk ≤ 70, корзины с 15 мин, квоты 6/ч, 60/сут).
- **Логи диагностики**: в `[scan]` добавлены `light={...}` и `deepFail={...}` (частота причин отсева),
  в `[deep]` — `trades=src:N diag={...}` (источник и объём сделок), до 300 сделок из Gecko.
- **Cron GitHub нестабилен** (~раз в 4–6 ч) → **loop-режим**: запуск по расписанию выполняет
  `MAX_RUNTIME_MIN=345 LOOP_COMMIT_STATE=1 node src/run.mjs` (цикл каждые 10 мин, ~5ч45м, коммит `state/` после каждого
  цикла с `pull --rebase` при конфликте пуша). `tools/dispatch.mjs` + задача Windows `sniper-signals-dispatch`
  (каждые 10 мин, `loop`) — «будильник» из локальной сети.
- **Инфраструктурный инцидент**: вспомогательный скрипт синхронизации загрузил устаревший локальный `state/state.json`
  (57 tracked, 0 published) поверх актуального (120 tracked, 5 published). Исправлено: синхронизация больше не трогает
  `state/`, состояние восстановлено из коммита `e9f917a` (5 публикаций: SONNY, Calla, FARTDRAFT, Achi, BROKBTC).
- Тесты: 26 → **27** (добавлен `normalizeGeckoTrade`), все проходят.

---

## Обновление: ранние монеты, читаемые сообщения, PNL-трекер, «живые» фильтры, нарративы

Что изменено (по запросу пользователя):

1. **Только ранние токены (MC $17k…$60k)** — правило «не мигрировал ИЛИ MC ≤ $60k»:
   `Dex.isMigrated({dexId, complete})` (`pumpfun` = bonding curve, `pumpswap`/`complete` = миграция);
   `filters.minMcUsd 17000`, `filters.maxMcUsd 60000` (для мигрировавших), `filters.maxMcCurveUsd 100000`
   (для кривой). Лёгкий фильтр: `MC<min` / `MC>max` / `MC>curve`, в сообщении — строка стадии
   (`🟢 Bonding curve` / `🔵 PumpSwap`).
2. **Читаемое сообщение** — блоки с заголовками и строками «• …», ИИ-анализ в `<blockquote>`,
   причины отдельными строками, ссылки и `Данные:` в `<i>`.
3. **Тихий локальный «будильник»** — задача `sniper-signals-dispatch` теперь запускает
   `wscript.exe //B //Nologo tools\dispatch-hidden.vbs` (без окна консоли); `dispatch.mjs` не создаёт
   новый запуск, если workflow уже идёт/в очереди.
4. **Трекер (`src/tracker.mjs`)** — в канале 2 «рабочих» сообщения: живая карточка текущего сигнала
   (обновляется каждый цикл: MC сейчас, PNL, максимум) и ИТОГ прошлого (правится из того же сообщения,
   макс. PNL, зачёт от `results.winPnlPct`). Старые итоги удаляются (`deleteMessage`), последние 2
   сообщения дня UTC остаются. В 00:00 UTC — `formatDaySummary` (сигналы, плюсы/минусы, винрейт,
   суммарный/средний макс. PNL, лучший/худший) и работа продолжается сразу. Состояние: `state.signals`.
5. **Фильтры «живого» графика** (`computeTraderProfile`, `freshWalletShare`): `minWallets`,
   `maxTradesPerWallet`, `maxTopWalletSharePct`, `maxFreshWalletsPct` (RPC `getSignaturesForAddress`,
   выборка до 6 покупателей), `minSmartMoney` (рано купили в первые 5 мин и держат ≥ 40%),
   `minKols` (только если `data/kol.json` не пуст; helper `tools/add-kol.mjs`). В сообщении — строки
   «Смарт-кошельки», «кошельков / сделок-на-кошелёк / топ-кошелёк», «🆕 Fresh wallets». Баннер
   `💎 СИЛЬНЫЙ СИГНАЛ`, когда смарт-кошельки/инфлюенсеры покупают и держат, органика ≥ 60%,
   fresh ≤ 15%, риск ≤ 40. Самообучение: токен дал ≥ +100% → ранние покупатели попадают в `state.smart`.
6. **Нарративы** (`src/analysis/narrative.mjs`): одно слово в тикерах/названиях ≥ `narrative.minTokens`
   токенов, часть из них — в трендах/бустах → к обычному сигналу добавляется срочный пост
   `⚡️ TWITTER NARRATIVE: «…»` (`formatNarrative`), пауза `narrative.cooldownHours` на слово; срочные
   посты тоже живут карточками и входят в итоги дня.
7. Тесты: 27 → **39** (трекер, профиль трейдеров, нарративы, MC-коридор, обновлённые форматы).

---

## Выкат v2 в Actions и связка с Chain Radar (support-bot + Mini App)

- **Chain Radar** (`../chain-radar/`): support-bot (Node 18+, CommonJS, 0 зависимостей: меню, категории поддержки,
  тикеты админам, Reply-ответы, VIP-заглушка, кнопка Mini App) + Mini App (`webapp/app.js`: проверка mint по
  DexScreener, карточка метрик, риск-бейдж, ссылки DexScreener/Axiom, VIP-модалка, поддержка/канал) + README.
  Проверки: `node --check` app.js/bot.js OK; 36/36 проверок чистой логики в vm-песочнице; id из `app.js` == id в `index.html`.
- **Выкат v2**: старый код в Actions (`run #223`, head `4e5667e`) отменён; в работу встал run `50814555564`
  (head `b423a5c`). Первый цикл v2 (14:42Z) создал в state ключи `signals`, `daySummary`, `smart`, `narratives`
  (`daySummary.date=2026-12-21`). Но до глубокой проверки никто не дошёл — light-фильтр отсекал всё
  (`MC<min`, `Liq`, `Liq/MC`, `vol5m`), поэтому light-пороги возвращены к значениям v1
  (Liq $4k, holders 70, top-10 45%, vol5m $150), коридор MC не менялся.
- **Тюнинг v2** (по `lastSkip`/`deepFail`): `minSmartMoney`/`earlyMinutes`, `freshWalletSamples`/`maxFreshWalletsPct`,
  `minWallets`, `minOrganicPct` — см. таблицу в корневом `implementation_plan.md`.

### (продолжение) Что показал живой лог loop-запуска и что исправлено

- Loop-запуск `50814555564` (head `b423a5c`) **не зависал**: циклы шли каждые 10 мин (14:42, 14:52, 15:02, 15:12, 15:22, 15:32),
  с 15:02 — уже с новыми порогами (`6855456` подтянулся через `pull --rebase`). Но **state перестал коммититься**
  после внешнего пуша `6855456`: `commitState()` в `run.mjs` падал на `git push` → `git pull --rebase --autostash`
  (молча, `stdio: ignore`). Исправлено: `src/statecommit.mjs` — коммит `state/state.json` через **GitHub REST API**
  (contents API, при 409 — повтор с новым sha), git-фолбэк с явным `user.*` и логом ошибок; `run.mjs` вызывает
  `commitState({ log })`; шаг workflow `Save state` теперь `node src/state-push.mjs`; в Run-шаг добавлен `GH_TOKEN`.
- Причина `deepFail: смарт-кошельков 0 < 2`: у токенов старше нескольких минут выборка Gecko (≤300 последних сделок)
  не покрывает первые 5 минут жизни → «ранних» структурно нет. В `computeTraderProfile()` добавлен фолбэк:
  если выборка не покрывает старт токена, «ранними» считаются первые `earlyMinutes` **выборки** (кто купил раньше
  остальных в видимом окне и держит ≥ 40% купленного).
- Тесты: **40/40 pass** (добавлен кейс на фолбэк «ранних»).
- Живые прогоны: `#231` (head `6855456`) — `due=109 → survivors=2 → deep=2 → смарт-кошельков 0 < 2`;
  `#233` (head `cb9ef2e`) — смарт-кошельки пройдены, стоп `organic 22.1% < 40%`; `Save state` → `[state] state закоммичен
  через API: b81bb6d` + `[state] ok`. `minOrganicPct` снижен 40 → 30 (`4ccbd53`, тесты 40/40).
- Боевой `run #234` (head `4ccbd53`, loop, запущен локальным «будильником») — первый цикл 15:57:33Z закоммитил state
  через API (`a44cbc9`, author/committer `signal-bot`, parent `4ccbd53`, только `state/state.json`).

---

## v3 — PNL на выходе, AI Risk v2, NARRATIVE KOL, Premium-эмодзи, справки, support-bot (24.12.2026 UTC)

- **Код в `main`**: `b398b78` (49 файлов). Тесты: **52/52 pass** (`node --test test/`), файлы `test/{risk,format,parsers,tracker,pipeline,emoji}.test.mjs`.
- **AI Risk v2** (`src/analysis/risk.mjs`): 14 факторов, у каждого — `note` для новичка; `RISK_MAX=218` (сумма весов),
  практическая шкала `SCALE=150` (≈150 «сырых» баллов = 100/100); уровни: ≤15 низкий, ≤30 умеренный, ≤55 повышенный, >55 высокий;
  строка «Вердикт: покупать — да» из сообщений убрана (`verdictCode` остался внутри).
- **Формат v3** (`src/analysis/format.mjs`): `formatSignal`, `formatLiveCard`, `formatResultCard`, `formatNarrative`,
  `formatDaySummary`; `caLine()` («📜 Контракт (CA)»), `fmtPnl` (типографский минус), `exitReasonText`, новые подписи
  («Топ-10 держателей (без пула)», «Свежие кошельки…», «Киты: 3 (держат 2 · продают 1)», «Смарт-кошельки (проверенные)»).
- **Трекер v3** (`src/tracker.mjs`): `shouldExit` — держим 30–50 мин, при `maxPnl ≥ 30%` продление до 180 мин и трейлинг −35 %,
  обвал −30 % за цикл закрывает сразу; `closeSignal` — удалить карточку → отправить ИТОГ → удалить прошлый ИТОГ;
  `dayStats` — винрейт и симуляция «100 % баланса» (`results.dayStartSol`); `trackCycle` — смена суток UTC:
  тихое закрытие → ИТОГИ ДНЯ → удаление всех сигналов/итогов дня.
- **Пайплайн**: `postedRecently(mint)` (один пост на минт), narrative заменяет обычный сигнал, `smart`-набор в `computeWhales`,
  `factsSnapshot` в записи сигнала, фильтр `filters.minSmartBuyers`, `strongReasons` (KOL/смарт держат, organic ≥ 60 %,
  свежие ≤ 15 %, риск ≤ 30).
- **Premium-эмодзи**: `src/lib/emoji.mjs` (`applyCustomEmoji`/`stripCustomEmoji`, ленивый кэш карты), `tools/emoji-ids.mjs`
  (режим `emoji`), `data/emoji.json` — **18/26** эмодзи из 6 паков; `telegram.mjs` подставляет `<tg-emoji>` с фолбэком.
- **Закрепы**: `src/content/pinned.mjs`, `docs/pinned/{howto,glossary,risk,day}.md`, `tools/post-pinned.mjs` (режим `pin`,
  идемпотентно по `data/pinned.json`); в канале закреплены 4 поста (354/356/358/360).
- **Support bot + Mini App**: `support-bot/bot.js` (админы из `TELEGRAM_ADMIN_IDS`, `commitDataApi`/`PERSIST_DATA`,
  `SUPPORT_MAX_RUNTIME_MIN`, ответ «тикет устарел»), `docs/` → GitHub Pages (https://amin228822.github.io/sniper-signals/, 200),
  workflow `.github/workflows/support-bot.yml` (concurrency `chain-radar-support`), `tools/dispatch.mjs` знает `support`
  и новые режимы.
- **Проверено в проде**: `mode=emoji` (18/26), `mode=pin` (4 закрепа), `mode=dry` (success; `candidates=51 due=37 survivors=0` —
  тихий рынок), `mode=loop` (run `51503395838`): `Christmas` опубликован с новыми полями, `bankrupt` закрыт новым сигналом
  (`exitPnlPct=-7.4`, `exitReason=new_signal`) — карточка удалена, ИТОГ отправлен.
- **Важно для локальной синхронизации**: `data/emoji.json` и `data/pinned.json` генерируются в Actions — их нельзя
  перезаписывать локальными копиями (были затёрты и восстановлены: `f32e5c8`).

---

## v4 — 2 сообщения в канале, ИИ-выход, карточка каждые 3–4 мин, плюсы в ИИ, ОБЩИЙ PNL дня, история колов + график (28.12.2026)

- **Канал = один ИТОГ + активные карточки.** `Tracker.prepareSlot` закрывает ВСЕ активные (и `signal`, и `narrative`),
  кроме тех, у кого пик ≥ `results.keepActivePnlPct` (100 %) — такие остаются (`kept:true`) и растут до обвала
  (трейлинг −35 % / обвал за цикл −30 %). `pruneOldResults` держит в канале один ИТОГ (последний).
- **ИИ сам решает выход** (`shouldExit(sig, now, cfg, ai)`): стоп-лосс **−30 %** (`stopLossPct`) — единственный способ
  закрыться в минус; в минусе выше −30 % сделка не закрывается по времени (ждём до 180 мин); откат от пика −35 %,
  обвал за цикл −30 %, риск «на сейчас» ≥ 60 (`aiExitRiskScore`) → `exitReason:"ai"`; время 50 мин — только в плюсе.
- **Живая карточка каждые 3–4 минуты**: `run.mjs` добавляет `trackTick` (`TRACK_INTERVAL_MIN`, дефолт 3.5) →
  `runTrackOnly()` в `pipeline.mjs` (только трекер, без фидов), полный скан остался раз в 10 мин. В карточке строка
  `🧠 ИИ: …` (`aiHoldNote`) и пометка `🔥 Растёт дальше` для `kept`.
- **Плюсы в ИИ-анализе**: `riskScore` теперь возвращает `pros[]` (16 возможных «сильных сторон» с пояснениями,
  порядок по важности: смарт/KOL/киты держат → органика → LP → распределение → …); в карточке блок `✅ Сильные стороны:`
  перед `⚠️ Риски:`. Строка `Данные: …` из футера убрана (ссылки + CA).
- **ИТОГ без «холдеров»** (и топ-10/organic/свежих) — только вход/выход/PnL/причина/максимум/время + CA + ссылки.
- **ИТОГИ ДНЯ по максимуму**: `dayStats` считает `tradePeakPnl` (maxPnlPct, а если пик 0 % — реальный минус на выходе),
  добавлены `pnlSum` (ОБЩИЙ PNL) и `xs` (иксы = баланс/старт); в сообщении строки «📈 ОБЩИЙ PNL …» и «🚀 ×N».
- **NARRATIVE KOL**: своя карточка (`🎯 NARRATIVE KOL · ГОРЯЧАЯ ТЕМА`), «🐦 Лента темы» + блок соседей по теме
  (`peers`: тикеры и MC из батча DexScreener); закрывается так же, как обычный кол.
- **Premium-эмодзи**: диагностика (`mode=diagnose`) подтвердила — Telegram принимает `tg-emoji` от бота
  (`OK Telegram custom emoji (tg-emoji)`), карта `data/emoji.json` 18/26 на месте; закрепы (`mode=pin`) отправляются
  с `emoji:false` — их оформление не трогаем.
- **Бот: история колов + график**: кнопка «📜 История колов» (state.json из репо), список с 🟢/🔴 и PNL, кнопки по
  токенам → PNG-график 5-минуток (`support-bot/chart.js`: свой PNG-энкодер на zlib + 5×7 шрифт для цен),
  🔵 вход / 🟡 максимум / ⚪ выход, свечи из GeckoTerminal OHLCV (пул из записи или DexScreener).
- **Mini App (docs/)**: новогодний вайб — canvas-снег, «сугробики» на кнопках/панелях (CSS), `🎄 Chain Radar`,
  приветствие «С Новым годом, Имя!».
- **Тесты**: 57/57 (`node --test test/`), добавлены кейсы на стоп-лосс/ИИ-выход/kept/prepareSlot-keep/пик-PNL дня/pros.
- **Прод**: v4 в `main` (`5043de5`, + `17b31b0` emoji-фикс), loop перезапущен; подтверждено живыми данными
  (`exitReason:"stop"` в state, коммиты каждые 3.5 мин, dry-run `success`, `diagnose` — `tg-emoji` OK).

---

## v5 — один ИТОГ (самолечение), прибыльные колы не закрываются новым, ОБЩИЙ PNL = компаунд, история в Mini App (31.12.2026)

- **Один ИТОГ в канале.** `pruneOldResults` больше не помечает сообщение удалённым при ошибке;
  `Tracker.healResults` вызывается на каждом тике `trackCycle`: (1) удаляет все «неудалённые» ИТОГи кроме
  последнего, (2) один раз проверяет записи с `resultDeleted:true` — если сообщение реально висит,
  добивает (`resultVerified`), (3) так же добивает зависшие карточки. Плюс режим `mode=heal`
  (`tools/heal-channel.mjs`) — разовая чистка последних 15 сделок (ИТОГи + карточки, даже с флагами).
  Диагностика подтвердила: `deleteMessage` работает (`message to delete not found` = уже удалено),
  «двойной ИТОГ» был из-за старой пометки при ошибке.
- **Новый кол ≠ закрытие прибыльного.** `prepareSlot` оставляет активными тех, у кого `lastPnlPct > 0`
  **или** пик ≥ `keepActivePnlPct` (100 %) — они растут до обвала/стоп-лосса; закрываются новым колом
  только минусные/нулевые (причина «новый сигнал (был в минусе)»).
- **ИТОГИ ДНЯ**: `Сигналов: N · NARRATIVE KOL: M` (всегда, даже 0); «📈 ОБЩИЙ PNL за день: ±X%» без
  пояснений в скобках; ОБЩИЙ PNL и «1 SOL → …» считаются **одинаково** — компаунд по лучшей точке
  графика (`compoundPct`/`xs`), минусы учтены.
- **Ряд MC для графиков**: `updatePeak` пишет `sig.series = [[t, mc], …]` (≤240 точек, у закрытой
  сделки прореживается до 90); `delete sig.factsSnapshot` у закрытых и чистка в `pruneState` —
  `state.json` был 1.1 МБ, станет заметно меньше.
- **Mini App**: раздел «📜 История колов» (список `🟢/🔴 $ТИКЕР … PNL` справа, зелёный/красный) →
  график по **MC** свечами 5 минут (🔵 вход / 🟡 пик / ⚪ выход, шкала MC), обновление каждые 5 минут.
  Из меню бота кнопка «История колов» убрана (меню: Support / VIP / Открыть приложение).
- **Premium-эмодзи — вердикт Telegram.** `mode=diagnose`: `custom_emoji в entities: 0`, при этом
  `getCustomEmojiStickers` → `валидных id: 2/2`. То есть Telegram принимает сообщение, но выбрасывает
  `custom_emoji`-сущности: ботам без купленного username на Fragment они недоступны (ограничение Bot API).
  Код уже отправляет `<tg-emoji>` — заработает сразу после покупки/привязки username к боту.
  Ошибки Telegram теперь логируются с описанием (`Telegram deleteMessage: Bad Request: …`).
- **Тесты**: 61/61 (`node --test test/`), новые кейсы: прибыльный кол не закрывается, series/даунсэмпл,
  `healResults` (обычный и «добить помеченный удалённым один раз»), дневная сводка (NARRATIVE KOL всегда,
  компаунд = ОБЩИЙ PNL).






