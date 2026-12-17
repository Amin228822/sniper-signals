# Sniper Signals — Telegram-канал сигналов pump.fun (полностью бесплатно)

Бот сам ищет новые токены pump.fun, проверяет их по бесплатным API и ончейн-данным
и публикует в Telegram-канал один «ALERT» на токен: рынок, холдеры, киты/инфлюенсеры,
Social-Onchain Sync, объяснимый AI Risk Score с причинами и вердиктом.

Всё, что написано в сообщении, берётся из реальных источников. Если источника нет —
в сообщении будет `n/a`, а если без метрики нельзя честно описать токен — сигнал
не публикуется вовсе (см. `REQUIRED_FIELDS` в `src/facts.mjs`).

---

## 0. Что уже развёрнуто и работает (без твоего участия)

| Что | Значение |
|---|---|
| Репозиторий | https://github.com/Amin228822/sniper-signals (публичный, Actions бесплатно) |
| Бот | @chain_radarr_bot (админ канала с правом публикации) |
| Канал | https://t.me/Onchain_radar_alerts (задано как `@Onchain_radar_alerts`) |
| Секреты репозитория | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (Settings → Secrets → Actions) |
| Расписание | GitHub `cron: "*/10 * * * *"`, но cron GitHub срабатывает нестабильно (раз в 4–6 ч) |
| Как решено | каждый запуск по расписанию работает как **loop**: `src/run.mjs` крутит циклы каждые 10 минут ~5ч45м и коммитит `state/` после каждого цикла. Одного срабатывания cron достаточно для непрерывной работы |
| Локальный «будильник» | Планировщик задач Windows `sniper-signals-dispatch` каждые 10 минут запускает `tools/dispatch.mjs` → просит GitHub запустить workflow в режиме `loop` (нужен токен GitHub из хранилища Windows — берётся сам через `git credential fill`). Удалить: `schtasks /Delete /TN "sniper-signals-dispatch" /F` |
| Статистика | `state/state.json` в репозитории: `tracked`, `published`, `day.count`, `hour.count` |

Быстрая ручная проверка из этого ПК (когда он включён):
```powershell
cd C:\Users\amin\.cline\data\workspaces\chat\sniper-signals
node tools/dispatch.mjs diagnose   # проверка источников (лог в GitHub → Actions)
node tools/dispatch.mjs dry        # один цикл без отправки
node tools/dispatch.mjs scan       # один боевой цикл
node tools/dispatch.mjs loop       # ~5ч45м непрерывно
```
Логи: https://github.com/Amin228822/sniper-signals/actions

Что реально доступно из GitHub Actions (проверено `diagnose`):
- ✅ Telegram (getMe/getChat), DexScreener, RugCheck, GeckoTerminal (иногда 429 — лимит 30 запр/мин на общий IP), Solana RPC (публичный).
- ❌ frontend-API pump.fun (`/coins` → 404/403/530). Поэтому: кандидаты — GeckoTerminal (new/trending пулы только `pumpfun`/`pumpswap`) + DexScreener boosts/profiles; сделки — GeckoTerminal `/pools/{pool}/trades`, фолбэк — разбор инструкций pump.fun из RPC; `комментарии pump.fun` в Social Heat недоступны (Social Heat считается по boosts + соцсетям).

---

## 1. Как выглядит сообщение

```
ALERT: $TOKEN (SOL) · Discover ✓
👁 38 наблюдают

MC: $85k | Liq: $12k (Liq/MC 14.1%) | возраст: 4ч
Холдеры: 450 | Топ-10 (Adjusted): 18%
Активность: 3 кита · 1 инфлюенсер зашли | Organic 72%
🔗 Sync: Social 85 | On-chain 60 → HIGH — всё честно

🤖 ИИ-анализ:
• AI Risk Score: 34/100 (low)
• Причины: концентрация топ-10: Топ-10 18% (+7) · низкая ликвидность: Liq/MC 14.1% (+5) · organic volume: 72% (+4)
• Риск рагпула: 19% (низкий)
• Bundle/Cluster: 1 кошелёк (2% supply)
• Organic volume: 72%
• Вердикт: покупать — да

CA_МОНЕТЫ
🔗 Axiom · pump.fun · DexScreener · RugCheck
Данные: DexScreener · pump.fun · RugCheck · 12:40 UTC
```

Откуда каждая строка:

| Строка | Источник (бесплатный) |
|---|---|
| MC, Liq, Liq/MC, объёмы, txns | DexScreener (пара) + pump.fun (кривая), цена SOL — DexScreener |
| возраст | `created_timestamp` pump.fun / `pairCreatedAt` DexScreener |
| Холдеры | RugCheck `totalHolders`; фолбэк — Solana RPC `getProgramAccounts` (счёт token-account'ов) |
| Топ-10 (Adjusted) | RugCheck `topHolders` без LP/пулов/сжигания/программ (`knownAccounts`) |
| киты | сделки: pump.fun `/trades/all` или RPC-разбор инструкций `buy`/`sell`; кит = покупка ≥ 1 SOL или нетто ≥ 3 SOL за 60 мин |
| инфлюенсеры | кошельки из `data/kol.json`, которые **купили** за окно |
| Organic volume | те же сделки: убираем создателя, insider-кошельки RugCheck и «моющих» (round-trip / > 8 сделок) |
| Social Heat | boosts DexScreener + комментарии pump.fun + наличие соцсетей (X API платный, поэтому без твитов) |
| On-chain Flow | уникальные покупатели за 5 мин, сделки/объём за 5 мин, перекос buy/sell |
| Sync | HIGH / MEDIUM / LOW: LOW = соцсети шумят, денег нет → красный флаг, сигнал не публикуется |
| AI Risk Score | детерминированная модель `src/analysis/risk.mjs`, 10 факторов с весами и «Причинами» |
| Риск рагпула | те же факторы, но только «раг-факторы» (ликвидность, топ-10, bundle, создатель, authorities, LP lock) |
| Bundle/Cluster | RugCheck: insider-холдеры (`bundlePct`, число кошельков) + `graphInsidersDetected` |
| Discover ✓ | токен в `data/discover.json` (ручной список из вкладки Discover Axiom) или из `AXIOM_*` (см. §8) |
| 👁 наблюдают | уникальные кошельки, торговавшие токеном за последние 5 минут (честная замена «глазика» Axiom) |
| 💬 Итог ИИ | необязательно: бесплатный Gemini (`GEMINI_API_KEY`), если ключа нет — строки нет |

---

## 2. Что нужно (всё бесплатно)

| Сервис | Зачем | Ключ | Где взять |
|---|---|---|---|
| Telegram-бот | публикация в канал | токен | @BotFather в Telegram |
| Telegram-канал | куда пишем | `chat_id` вида `-100…` | создать канал, добавить бота админом |
| GitHub | запуск по расписанию (Actions) | — | github.com (бесплатный аккаунт) |
| Helius RPC | ончейн-данные (киты, холдеры-фолбэк) | `HELIUS_API_KEY` (необяз.) | dashboard.helius.dev → Free |
| Google AI Studio | «Итог ИИ» одной фразой | `GEMINI_API_KEY` (необяз.) | aistudio.google.com → Get API key |
| DexScreener, RugCheck, pump.fun, GeckoTerminal | рынок/холдеры/риски/фиды | **ключи не нужны** | — |

Без Helius всё работает на публичном `https://api.mainnet-beta.solana.com` (медленнее,
лимиты жёстче, `getProgramAccounts` может быть недоступен — тогда «Холдеры» только из RugCheck).
Без Gemini просто не будет строки «💬 Итог ИИ».

---

## 3. Шаг за шагом (с нуля)

### Шаг 1. Создать бота в Telegram
1. Открой в Telegram `@BotFather`, нажми Start.
2. Отправь `/newbot`, придумай имя (например `Sniper Signals`) и username `…bot`.
3. BotFather пришлёт строку вида `7123456789:AAH…` — это `TELEGRAM_BOT_TOKEN`.
   Никому не показывай (в GitHub он попадёт только в Secrets).

### Шаг 2. Создать канал и добавить бота
1. В Telegram: New Channel → имя → тип «Публичный» или «Приватный» (любой).
2. Настройки канала → Administrators → Add Admin → найди своего бота → включи право
   **Post messages** (Публикация сообщений). Остальные права можно выключить.
3. Узнать `TELEGRAM_CHAT_ID`:
   - если канал **публичный** с username `@my_signals`, то `chat_id` = `@my_signals`;
   - для любого канала: добавь бота админом и открой в браузере
     `https://api.telegram.org/bot<ТОКЕН>/getUpdates` — в ответе будет
     `my_chat_member.chat.id` (например `-1002233445566`). Это и есть `TELEGRAM_CHAT_ID`;
   - либо перешли любой пост канала боту `@username_to_id_bot` — он покажет ID канала.

### Шаг 3. Положить код в GitHub
1. Создай на github.com репозиторий `sniper-signals` (Public — бесплатные Actions без лимита минут;
   можно Private, тогда cron реже, см. §6).
2. Загрузи всё содержимое этой папки (`src/`, `data/`, `test/`, `state/`, `.github/`, `package.json`,
   `.env.example`, `README_RU.md`) — через веб-интерфейс (Add file → Upload files) или `git push`.
   Папка `.github` должна попасть в репозиторий — без неё Actions не запустится.
3. Никогда не загружай `.env` (в нём ключи). Он в `.gitignore`.

### Шаг 4. Секреты репозитория
GitHub → репозиторий → **Settings → Secrets and variables → Actions → New repository secret**:

| Имя | Значение |
|---|---|
| `TELEGRAM_BOT_TOKEN` | токен из шага 1 |
| `TELEGRAM_CHAT_ID` | id канала из шага 2 (`-100…` или `@username`) |
| `HELIUS_API_KEY` | ключ Helius (можно пропустить) |
| `GEMINI_API_KEY` | ключ Gemini (можно пропустить) |

### Шаг 5. Первый запуск и проверка
1. Вкладка **Actions** → если просят, нажми «I understand my workflows, enable them».
2. Слева выбери **Signal scan** → **Run workflow**:
   - `mode = diagnose` → Run: бот проверит Telegram, RPC, pump.fun, DexScreener, GeckoTerminal,
     RugCheck и сделки; в логе будет `OK/FAIL` по каждому источнику и какие поля пришли.
   - `mode = dry` → Run: полный цикл, но **без отправки** — готовое сообщение печатается в лог.
     Может быть пусто: токен становится кандидатом только через 20 минут после создания,
     а состояние копится между запусками — первые сигналы обычно на 2–3-м запуске.
   - `mode = scan` → Run: боевой запуск (публикация в канал).
3. Если diagnose показал `FAIL Telegram` — перепроверь токен и что бот админ канала.
   `FAIL pump.fun` — это Cloudflare, не страшно: кандидаты придут из GeckoTerminal и DexScreener,
   а детали токена — из DexScreener/RugCheck.

### Шаг 6. Расписание и лимиты
Workflow содержит `cron: "*/10 * * * *"` и режим `loop`: каждый запуск **по расписанию**
выполняет `MAX_RUNTIME_MIN=345 LOOP_COMMIT_STATE=1 node src/run.mjs` — то есть ~5ч45м
циклов по 10 минут (`SCAN_INTERVAL_MIN`), после каждого цикла `state/state.json`
коммитится в репозиторий. Пока один loop-запуск работает, остальные триггеры ждут
в очереди (`concurrency: group: sniper-signals`) и подхватывают эстафету после него.

Зачем так: бесплатный cron GitHub для публичных репозиториев срабатывает нестабильно
(наблюдались интервалы 4–6 часов). Loop-режим превращает одно срабатывание в почти
непрерывную работу. Дополнительно можно «будить» workflow с любого ПК скриптом
`tools/dispatch.mjs` (см. §0) или вручную: Actions → Signal scan → Run workflow → `mode=loop`.

- **Публичный** репозиторий — Actions бесплатно без лимита минут (рекомендуется).
- **Приватный** — 2000 минут/мес, loop-режим не подойдёт: используй `mode=scan` по `*/30 * * * *`.

### Шаг 7. Настроить пороги (`data/settings.json`)
| Поле | Смысл | По умолчанию |
|---|---|---|
| `filters.minAgeMin` / `maxAgeHours` | возраст токена, когда оцениваем | 15 мин / 10 ч |
| `filters.minMcUsd` / `maxMcUsd` | коридор капитализации | $20k / $3M |
| `filters.minLiqUsd`, `minLiqMcPct` | ликвидность и Liq/MC | $4k, 4% |
| `filters.minHolders` | минимум холдеров | 70 |
| `filters.maxTop10AdjustedPct` | максимум топ-10 (adjusted) | 45% |
| `filters.maxBundlePct` | максимум bundle/insider | 15% |
| `filters.minOrganicPct` | минимум органического объёма | 25% |
| `filters.minVolumeM5Usd` | минимум объёма за 5 минут | $150 |
| `filters.maxRiskScore` | максимальный AI Risk Score для публикации | 70 |
| `whales.tradeSol` / `positionSol` | порог «кита» | 1 SOL / 3 SOL |
| `quota.maxPerHour` / `maxPerDay` / `minGapMinutes` | ~50 сигналов/сутки | 6 / 60 / 2 |
| `eval.bucketsMin` | в каком возрасте перепроверять токен | 15, 45, 90, 180, 360, 480 мин |
| `eval.maxDeepPerRun` | сколько токенов глубоко проверять за запуск | 8 |
| `eval.maxDuePerRun` | сколько токенов проверять лёгким фильтром за запуск | 60 |

Меняешь файл прямо в GitHub (карандаш → Commit) — следующий запуск уже с новыми порогами.
Больше сигналов: ниже `minMcUsd`, `minHolders`, `minVolumeM5Usd`, `maxRiskScore`, выше
`maxPerHour`/`maxPerDay`. Меньше и качественнее — наоборот.

### Шаг 8. Discover ✓, инфлюенсеры, (опц.) Axiom
- `data/discover.json` → `mints: ["<CA>", …]` — адреса токенов, которые ты видишь во вкладке
  Discover в Axiom. Пока минт в списке — в сообщении `Discover ✓`. Бесплатного API у Axiom нет
  (сайт за Cloudflare + нужна сессия), поэтому список ведётся вручную: увидел в Discover — добавил CA.
  Экспериментально: секреты `AXIOM_DISCOVER_URL` + `AXIOM_COOKIE` из DevTools браузера — тогда
  бот пробует брать список сам, а при ошибке молча возвращается к ручному списку.
- `data/kol.json` → `wallets: ["<адрес>", { "address": "…", "name": "ник" }]` — известные
  инфлюенсеры/KOL. Бот считает только тех, кто **реально купил** за последние 60 минут.
  Пустой список = «0 инфлюенсеров» (ничего не выдумывается).
- `👁 наблюдают` — уникальные кошельки, торговавшие токеном за 5 минут (`watchers.windowMin`).

### Шаг 9. Локальный запуск (по желанию)
```powershell
cd sniper-signals
$env:TELEGRAM_BOT_TOKEN="…"; $env:TELEGRAM_CHAT_ID="-100…"; $env:HELIUS_API_KEY="…"
node src/diagnose.mjs        # проверка источников
node src/scan.mjs --dry-run  # один цикл без отправки
node --test test/risk.test.mjs test/format.test.mjs test/parsers.test.mjs
```
Node 20+ (проверено на 26), зависимостей npm нет — `npm install` не нужен.
С некоторых домашних/российских сетей `api.dexscreener.com`, `api.telegram.org`,
`frontend-api.pump.fun`, `api.mainnet-beta.solana.com` не открываются (DNS отдаёт чужие IP) —
тогда локальный запуск не сработает, и это ещё одна причина держать бота в GitHub Actions.

---

## 4. Как это устроено (файлы)

```
sniper-signals/
  src/
    config.mjs              настройки (data/settings.json + env), дефолты
    lib/http.mjs            fetch с таймаутами/ретраями/паузой на хост
    providers/
      pumpfun.mjs           frontend-API pump.fun (зеркала + браузерные заголовки)
      dexscreener.mjs       батч пар (30 минтов/запрос), boosts, profiles
      geckoterminal.mjs     новые/трендовые пулы + пулы токена + сделки пула
      rugcheck.mjs          отчёт RugCheck → плоские метрики (extractRug)
      rpc.mjs               Solana JSON-RPC (Helius/public)
      trades.mjs            сделки: pump.fun /trades/all → GeckoTerminal → RPC-разбор buy/sell
      axiom.mjs             Discover из Axiom (опционально: вручную/сессия)
    analysis/
      metrics.mjs           👁 наблюдатели, киты/KOL, organic, Social Heat, Flow, Sync
      risk.mjs              объяснимый AI Risk Score + риск рагпула + вердикт
      format.mjs            рендер HTML-сообщения для Telegram
      llm.mjs               «Итог ИИ» (Gemini, опционально)
    facts.mjs               рыночные метрики + проверка обязательных данных
    state.mjs               state/state.json (трекинг, публикации, квоты)
    telegram.mjs            Bot API (sendMessage и т.д.)
    pipeline.mjs            один цикл: фиды → фильтр → проверка → публикация
    scan.mjs                точка входа: один цикл (scan/dry)
    run.mjs                 точка входа: 24/7 или loop (MAX_RUNTIME_MIN, коммит state)
    diagnose.mjs            проверка всех источников
  tools/
    dispatch.mjs            «будильник»: просит GitHub запустить workflow (scan/dry/diagnose/loop)
  data/
    settings.json           пороги фильтров, киты, квоты, окна оценки
    kol.json                список KOL-кошельков (ручной)
    discover.json           токены Discover Axiom (ручной)
  state/                    состояние бота (коммитится workflow)
  test/                     27 юнит-тестов (risk / format / парсеры / pipeline)
  .github/workflows/scan.yml  cron + ручной запуск; по расписанию — loop-режим
```

Цикл:
1. **Фиды кандидатов** — новые монеты pump.fun, новые пулы GeckoTerminal, boosts/profiles DexScreener.
   Все новые минты попадают в `state.tracked` с временем создания.
2. **Быстрый фильтр** — батч DexScreener (30 адресов за запрос): MC, ликвидность, Liq/MC, объём 5 мин.
   Кандидаты проверяются в «корзинах» возраста: 20 мин, 1 ч, 2 ч, 4 ч, 7 ч.
3. **Глубокая проверка** — pump.fun (детали кривой), RugCheck (холдеры, топ-10, инсайдеры, LP),
   сделки (киты, KOL, organic, 👁), Social Heat / On-chain Flow / Sync.
4. **AI Risk Score** — детерминированная модель, показывает факторы и баллы.
5. **Фильтры + квоты** — публикуем, только если все пороги пройдены и есть все обязательные данные.
6. **Публикация** — Telegram Bot API (HTML, без превью), запись в `state.published`.

---

## 5. Честность и ограничения (что важно знать)

- **Ничего не выдумывается.** Нет данных — `n/a`. Нет обязательной метрики (киты, холдеры, топ-10,
  MC, ликвидность, возраст) — сигнал не уходит.
- **AI Risk Score — не нейросеть, а объяснимая формула** (10 факторов, веса в `src/analysis/risk.mjs`).
  «ИИ» здесь в смысле «автоматическая оценка по фактам»; если задать `GEMINI_API_KEY`, добавляется
  одна фраза от Gemini, но оценка всё равно считается формулой.
- **X/Twitter.** Бесплатного поиска постов у X нет (API платный). Social Heat считается по измеримым
  сигналам: boosts DexScreener + комментарии pump.fun + наличие соцсетей. Настоящие твиты — только
  с платным X API, это уже не «0 рублей».
- **Axiom Discover.** Публичного бесплатного API нет — `data/discover.json` вручную (или сессия, §8).
- **👁 наблюдают** — уникальные торгующие кошельки за 5 минут, а не просмотры страницы Axiom.
- **pump.fun frontend API неофициальный** и с серверных IP часто закрыт (из GitHub Actions: `/coins` →
  404/403/530). Код пробует 5 зеркал; если все закрыты, кандидаты приходят из GeckoTerminal
  (`new_pools`/`trending_pools`, только пулы `pumpfun`/`pumpswap`) и DexScreener (boosts/profiles),
  а метрики — из DexScreener/RugCheck/GeckoTerminal/RPC. `reply_count` (комментарии pump.fun) тогда
  недоступен → Social Heat считается по boosts и соцсетям.
- **Сделки (киты, 👁, organic).** Цепочка источников: 1) pump.fun `/trades/all/{mint}`; 2) GeckoTerminal
  `/networks/solana/pools/{pool}/trades` (до 300 последних сделок, SOL = volume_in_usd / цена SOL;
  лимит Gecko — 30 запросов/мин на IP, бывает 429 → тогда сделки будут при следующей проверке токена);
  3) Solana RPC: подписи bonding curve + разбор инструкций pump.fun `buy`/`sell`
  (`trades.rpcLimit`, по умолчанию 30 транзакций). Если ни один источник не дал сделок — киты `n/a`
  и сигнал не публикуется (честно).
- **Organic volume** = объём без создателя, insider-кошельков RugCheck и «моющих» кошельков
  (> 8 сделок за окно или быстрый round-trip buy→sell ≤ 120 с). У свежих «хайповых» токенов
  органика часто 5–25% из-за ботов — это нормальный результат измерения, а не ошибка.
- **Лимиты бесплатных API.** DexScreener — без ключа (пауза 180 мс между запросами), RugCheck —
  350 мс и кэш 10 минут, GeckoTerminal — 500 мс, Helius free — 1M кредитов/мес (на ~50 сигналов/сутки
  хватает с запасом).
- **GitHub cron** неточный (±минуты); `state` коммитится в репозиторий — это ожидаемо.
- **Не финансовая рекомендация.** Вердикт — алгоритм по данным; решение принимает человек.

---

## 6. Частые проблемы

| Симптом | Причина / решение |
|---|---|
| `Telegram sendMessage: Bad Request: chat not found` | неверный `TELEGRAM_CHAT_ID`; проверь `-100…` или `@username` |
| `Telegram sendMessage: Bad Request: not enough rights` | бот не админ канала или без права «Post messages» |
| `FAIL pump.fun` в diagnose | Cloudflare режет IP — нормально; остальные источники работают |
| `FAIL Solana RPC` | публичный RPC с лимитом → добавь `HELIUS_API_KEY` |
| `FAIL Telegram getMe` | в токене пробел/перенос; создай секрет заново |
| Сигналов нет, хотя dry-run показывает токены | квота или `state` уже пометил их опубликованными; смотри логи `[quota]` |
| Сигналов нет вообще | ослабь пороги (Шаг 7); проверь, что в логе `due>0 survivors>0` |
| Хочется «сбросить» всё | удали `state/state.json` в репозитории (Commit) — бот начнёт с чистого листа |
| Локально все источники `FAIL(TimeoutError)` | DNS-блокировка сети (Шаг 9) — запускай в Actions |

---

## 7. Режим 24/7 на другом хостинге (необязательно)

Если захочется без cron (цикл каждые N минут + `/health`):
1. Render.com → New → **Web Service** (free, карта не нужна) → подключи репозиторий.
2. Build command: пусто; Start command: `node src/run.mjs`.
3. Environment: те же переменные + `SCAN_INTERVAL_MIN=10` (PORT Render задаёт сам).
4. Free-инстанс засыпает через 15 минут без HTTP-запросов — «буди» его бесплатным мониторингом
   (например cron-job.org каждые 5 минут на `/health`), либо просто оставь GitHub Actions.

---

## 8. Дисклеймер

Бот публикует только проверяемые цифры из открытых источников и алгоритмическую оценку риска.
Это не инвестиционная рекомендация: мемкоины на pump.fun теряют деньги в большинстве случаев.




