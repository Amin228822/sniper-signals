# Sniper Signals — Telegram-канал сигналов pump.fun (полностью бесплатно)

Бот сам ищет новые токены pump.fun, проверяет их по бесплатным API и ончейн-данным
и публикует в Telegram-канал один «ALERT» на токен: рынок, холдеры, киты/KOL/смарт-кошельки
(держат или продают), Social-Onchain Sync и объяснимый AI Risk Score v2 (14 факторов,
у каждого — человеческое пояснение).

Дальше сигнал живёт как **живая карточка** (обновляется каждый цикл), а при выходе
закрывается **ИТОГОМ** — PNL считается именно на выходе: по времени (30–50 мин),
по откату от пика (−35 %), по резкому обвалу за цикл (−30 %) или по новому сигналу.
Плюс срочные посты **NARRATIVE KOL** (когда тема разгоняется), **ИТОГИ ДНЯ** в 00:00 UTC
с симуляцией «старт 1 SOL», закреплённые справки-посты, Telegram Premium эмодзи
(`tg-emoji`) и бот поддержки с Mini App.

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
| Локальный «будильник» | Планировщик задач Windows `sniper-signals-dispatch` каждые 10 минут запускает `tools/dispatch.mjs` через `tools/dispatch-hidden.vbs` (`wscript.exe //B //Nologo`) — **без окна консоли** (раньше мелькало чёрное окно). Если workflow уже идёт или стоит в очереди — новый запуск не создаётся. Удалить: `schtasks /Delete /TN "sniper-signals-dispatch" /F` |
| Сообщения в канале | не спам: **одна живая карточка** на активный сигнал (правится каждый цикл) → при выходе карточка **удаляется** и приходит **ИТОГ** (PNL на выходе ± причина); в канале остаётся **только один ИТОГ** (предыдущий удаляется); в 00:00 UTC — **ИТОГИ ДНЯ** + все сигналы/итоги дня удаляются, ИТОГИ ДНЯ остаются |
| Закреплённые справки | 4 поста (`docs/pinned/howto.md`, `glossary.md`, `risk.md`, `day.md`) отправляются и закрепляются в канале один раз: `mode=pin` (`tools/post-pinned.mjs`); id хранятся в `data/pinned.json` |
| Premium-эмодзи | `data/emoji.json` — карта `custom_emoji_id` из паков пользователя; заполняется `mode=emoji` (`tools/emoji-ids.mjs`); при отправке `<tg-emoji>` подставляется в текст, если Telegram не принял — фолбэк на обычные символы |
| Бот поддержки | `support-bot/bot.js` (workflow **Support bot**, `.github/workflows/support-bot.yml`): `/start`-меню, VIP-алерт, кнопка Mini App, тикеты → админу (`TELEGRAM_ADMIN_IDS`), админ отвечает **Reply** → ответ уходит пользователю |
| Mini App (лендинг) | GitHub Pages из папки `docs/`: https://amin228822.github.io/sniper-signals/ (кнопка «Открыть приложение» в боте) |
| Статистика | `state/state.json` в репозитории: `tracked`, `published`, `day.count`, `hour.count`, `signals` (вход по MC, максимум, PNL сейчас/на выходе, причина выхода), `daySummary` (по дням UTC), `smart` (выученные смарт-кошельки), `narratives` |

Быстрая ручная проверка из этого ПК (когда он включён):
```powershell
cd C:\Users\amin\.cline\data\workspaces\chat\sniper-signals
node tools/dispatch.mjs diagnose   # проверка источников (лог в GitHub → Actions)
node tools/dispatch.mjs dry        # один цикл без отправки
node tools/dispatch.mjs scan       # один боевой цикл
node tools/dispatch.mjs loop       # ~5ч45м непрерывно
node tools/dispatch.mjs emoji      # собрать id Premium-эмодзи → data/emoji.json
node tools/dispatch.mjs pin        # отправить и закрепить справки в канале
node tools/dispatch.mjs support    # бот поддержки (workflow Support bot)
```
Логи: https://github.com/Amin228822/sniper-signals/actions

Что реально доступно из GitHub Actions (проверено `diagnose`):
- ✅ Telegram (getMe/getChat), DexScreener, RugCheck, GeckoTerminal (иногда 429 — лимит 30 запр/мин на общий IP), Solana RPC (публичный).
- ❌ frontend-API pump.fun (`/coins` → 404/403/530). Поэтому: кандидаты — GeckoTerminal (new/trending пулы только `pumpfun`/`pumpswap`) + DexScreener boosts/profiles; сделки — GeckoTerminal `/pools/{pool}/trades`, фолбэк — разбор инструкций pump.fun из RPC; `комментарии pump.fun` в Social Heat недоступны (Social Heat считается по boosts + соцсетям).

---

## 1. Как выглядит сообщение

Обычный сигнал (v3, читаемые блоки):

```
🚨 $TOKEN · Solana · 🟢 Bonding curve · Discover ✓
💎 СИЛЬНЫЙ СИГНАЛ — KOL держат (1) · смарт-кошельки держат (3) · organic 72% · свежие кошельки 10% · риск 28/100

📊 Рынок
• MC: $85k
• Ликвидность: $12k · 14.1% от MC
• объём 5м: $5k · сделки 5м: 30 покупок / 10 продаж
• Возраст: 4ч

👥 Холдеры
• Всего: 450
• Топ-10 держателей (без пула): 18%
• Бандлы/кластеры: 1 кошелёк (2% supply)

🐋 Активность
• Киты: 3 (держат 2 · продают 1)
• Инфлюенсеры (KOL): 1 (держат 1 · продают 0)
• Смарт-кошельки (проверенные): 3 (держат 3 · продают 0)
• Ранние покупатели (держат): 2
• Organic volume: 72%
• кошельков 14 · сделок/кошелёк 1 · топ-кошелёк 27.9% объёма
• Свежие кошельки (новые, без истории): 10%
• Sync: Social 85 · On-chain 60 → HIGH — всё честно
• 👁 Наблюдают за 5 мин: 38

🤖 ИИ-анализ
> AI Risk Score: 34/100 · повышенный
> Риск рагпула: 19% · низкий
> Факторы:
> • концентрация топ-10 — 18% (+5): 10 крупнейших кошельков держат почти всё — могут обвалить цену
> • свежие кошельки — 25% покупателей (+8): много кошельков без истории — признак ботов и мультиаккаунтов
> • поток китов — 2 продают / 0 держат (+6): киты выходят в минус

🔗 Axiom · pump.fun · DexScreener · RugCheck
📜 Контракт (CA): CA_МОНЕТЫ
Данные: DexScreener · pump.fun · RugCheck · 12:40 UTC
```

Строки «Вердикт: покупать — да» больше нет: бот публикует только то, что прошло фильтры,
а блок риска честно показывает, чем именно токен опасен (у каждого фактора — пояснение
для новичка).

Дальше это же сообщение живёт как **живая карточка** (обновляется каждый цикл):

```
🚨 $TOKEN · Solana · 🟢 Bonding curve
живая карточка · обновляется каждый цикл

💰 Вход: MC $34k → сейчас: MC $52k
📈 PNL сейчас: +53% · максимум: +71% (MC $58k)
⏱ В сделке: 42м
👥 холдеры 450 · топ-10 18% · organic 72% · свежие 10%
🐋 киты 3 (2 держат · 1 продают) · KOL 1 · смарт 3

🤖 ИИ-анализ сейчас
> AI Risk Score: 41/100 · повышенный
> Риск рагпула: 22% · низкий

🔗 Axiom · pump.fun · DexScreener
📜 Контракт (CA): CA_МОНЕТЫ
```

Когда сделка закрывается (по времени, по откату от пика, по обвалу или при новом сигнале),
**карточка удаляется** и в канал приходит **ИТОГ** — PNL считается на выходе:

```
✅ ИТОГ: $TOKEN · PNL +71%

• Вход: MC $34k
• Выход: MC $58k → PNL +71%
• Причина выхода: откат от пика
• Максимум в сделке: MC $58k (+71%)
• В сделке: 1ч 20м

👥 холдеры 450 · топ-10 18% · organic 72%

📜 Контракт (CA): CA_МОНЕТЫ
🔗 DexScreener · Axiom
```

Правила выхода (`results.*` в `data/settings.json`): держим минимум 30 минут, обычно
закрываем на 50-й минуте; если максимум был ≥ +30 % — держим до 180 минут и выходим по
откату −35 % от пика; резкий обвал −30 % за один цикл закрывает сразу. Одновременно в канале
живёт только один ИТОГ — предыдущий удаляется. В 00:00 UTC публикуются итоги дня, а все
сигналы и итоги этого дня удаляются из канала (ИТОГИ ДНЯ остаются):

```
📊 ИТОГИ ДНЯ · 2026-12-17 (UTC)

Сигналов: 12 (NARRATIVE KOL: 2)
🟢 в плюсе: 7 · 🔴 в минусе: 5
🎯 Винрейт: 58%
🏆 Лучший: $XYZ +310%
💀 Худший: $ABC −12%

💼 Если заходить во все сигналы дня по 100% баланса (старт 1 SOL):
1 SOL → 2.41 SOL (+141%)
```

Если тема разгоняется (одно слово в тикерах сразу у нескольких токенов из трендов/бустов) —
вместо обычного сигнала уходит **NARRATIVE KOL**: срочный пост по теме, с тем же блоком
фактов и риска; он тоже живёт живой карточкой, закрывается ИТОГОМ и попадает в итоги дня.

```
❗ NARRATIVE KOL | $TOKEN — Token Name

🔥 Тема «AI»: 4 токенов с этим словом в трендах/бустах — тема разгоняется, и этот токен — один из лидеров движения.
NARRATIVE KOL — отдельный пост по нарративу; он тоже идёт в итоги дня.

📊 Рынок
• MC: $85k
...
```

Откуда каждая строка:

| Строка | Источник (бесплатный) |
|---|---|
| Стадия (Bonding curve / PumpSwap) | DexScreener `dexId`: `pumpfun` = ещё на кривой, `pumpswap` = уже мигрировал; плюс pump.fun `complete` |
| MC, Liq, Liq/MC, объёмы, txns | DexScreener (пара) + pump.fun (кривая), цена SOL — DexScreener |
| возраст | `created_timestamp` pump.fun / `pairCreatedAt` DexScreener |
| Холдеры | RugCheck `totalHolders`; фолбэк — Solana RPC `getProgramAccounts` (счёт token-account'ов) |
| Топ-10 (Adjusted) | RugCheck `topHolders` без LP/пулов/сжигания/программ (`knownAccounts`) |
| киты | сделки: pump.fun `/trades/all` или RPC-разбор инструкций `buy`/`sell`; кит = покупка ≥ 1 SOL или нетто ≥ 3 SOL за 60 мин; бот делит их на **держат / продают** |
| инфлюенсеры (KOL) | кошельки из `data/kol.json` (`tools/add-kol.mjs`), которые торговали за окно; показывается, сколько **держат**, сколько **продают** |
| смарт-кошельки | ранние покупатели (первые `filters.earlyMinutes` минут) + выученные `state.smart`; бот показывает, сколько **держат / продают** |
| кошельков / сделок-на-кошелёк / топ-кошелёк | профиль сделок за 60 мин: сколько уникальных кошельков, сделок на кошелёк, доля объёма топ-кошелька |
| 🆕 Fresh wallets | Solana RPC `getSignaturesForAddress` по выборке крупнейших покупателей: доля кошельков, у которых вся история ≤ 2 транзакций или первая транзакция моложе 24 ч |
| Organic volume | те же сделки: убираем создателя, insider-кошельки RugCheck и «моющих» (round-trip / > 8 сделок) |
| Social Heat | boosts DexScreener + комментарии pump.fun + наличие соцсетей (X API платный, поэтому без твитов) |
| On-chain Flow | уникальные покупатели за 5 мин, сделки/объём за 5 мин, перекос buy/sell |
| Sync | HIGH / MEDIUM / LOW: LOW = соцсети шумят, денег нет → красный флаг, сигнал не публикуется |
| AI Risk Score | детерминированная модель v2 `src/analysis/risk.mjs`: 14 факторов с весами, у каждого — пояснение (note); шкала практическая: ~150 «сырых» баллов ≈ 100/100 |
| Риск рагпула | те же факторы, но только «раг-факторы» (ликвидность, топ-10, bundle, создатель, authorities, LP lock) |
| Bundle/Cluster | RugCheck: insider-холдеры (`bundlePct`, число кошельков) + `graphInsidersDetected` |
| Discover ✓ | токен в `data/discover.json` (ручной список из вкладки Discover Axiom) или из `AXIOM_*` (см. §8) |
| 👁 наблюдают | уникальные кошельки, торговавшие токеном за последние 5 минут (честная замена «глазика» Axiom) |
| 💬 Итог ИИ | необязательно: бесплатный Gemini (`GEMINI_API_KEY`), если ключа нет — строки нет |
| PNL сейчас / макс. / на выходе | `(MC — максимум после входа или MC на выходе — минус MC при публикации) / MC при публикации`; в ИТОГ попадает PNL именно на выходе |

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
| `TELEGRAM_ADMIN_IDS` | id админов бота поддержки через запятую (нужен для workflow **Support bot**) |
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
   - `mode = loop` → Run: ~5ч45м непрерывных циклов (так же работает cron).
   - `mode = emoji` → Run: собрать `custom_emoji_id` паков в `data/emoji.json`.
   - `mode = pin` → Run: отправить и закрепить справки-посты в канале.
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
| `filters.minMcUsd` | минимальная капитализация | $17k |
| `filters.maxMcUsd` | максимум для токена, который **уже мигрировал** (PumpSwap) | $60k |
| `filters.maxMcCurveUsd` | максимум для токена **на bonding curve** (миграция у pump.fun ~$65–70k) | $100k |
| `filters.minLiqUsd`, `minLiqMcPct` | ликвидность и Liq/MC | $4k, 4% |
| `filters.minHolders` | минимум холдеров | 70 |
| `filters.maxTop10AdjustedPct` | максимум топ-10 (adjusted) | 45% |
| `filters.maxBundlePct` | максимум bundle/insider | 12% |
| `filters.minOrganicPct` | минимум органического объёма | 30% |
| `filters.minVolumeM5Usd` | минимум объёма за 5 минут | $150 |
| `filters.maxRiskScore` | максимальный AI Risk Score для публикации | 65 |
| `filters.minWallets` | минимум уникальных кошельков за час (живой график, не бот) | 12 |
| `filters.maxTradesPerWallet` | максимум сделок на кошелёк (много = бот/моющий) | 4.5 |
| `filters.maxTopWalletSharePct` | максимум доли объёма одного кошелька | 30% |
| `filters.maxFreshWalletsPct` | максимум «свежих» кошельков (RPC-проверка истории) | 35% |
| `filters.freshWalletSamples` / `freshWalletHours` | сколько кошельков проверять / порог «свежести» | 6 / 24 ч |
| `filters.minSmartMoney` | минимум «смарт-кошельков» (рано купили и держат) | 2 |
| `filters.minKols` | минимум покупок от KOL из `data/kol.json` (работает, только если список не пуст) | 1 |
| `filters.minSmartBuyers` | минимум смарт-кошельков, которые **купили и держат** (0 = не фильтруем, только показываем) | 0 |
| `filters.earlyMinutes` | окно «раннего» покупателя для смарт-кошельков | 5 мин |
| `whales.tradeSol` / `positionSol` | порог «кита» | 1 SOL / 3 SOL |
| `quota.maxPerHour` / `maxPerDay` / `minGapMinutes` | лимит публикаций | 6 / 60 / 2 мин |
| `eval.bucketsMin` | в каком возрасте перепроверять токен | 15, 45, 90, 180, 360, 480 мин |
| `eval.maxDeepPerRun` | сколько токенов глубоко проверять за запуск | 10 |
| `eval.maxDuePerRun` | сколько токенов проверять лёгким фильтром за запуск | 60 |
| `results.holdMinMinutes` | минимальный срок удержания (раньше не выходим) | 30 мин |
| `results.holdBaseMinutes` | обычное время выхода по времени | 50 мин |
| `results.holdExtendedMinutes` / `extendMinPnlPct` | если максимум был ≥ этого PNL — держим дольше | 180 мин / 30% |
| `results.trailingStopFromPeakPct` | выход при откате от пика на столько (после продления) | 35% |
| `results.crashOneCyclePct` | выход при резком обвале за один цикл | 30% |
| `results.dayStartSol` | старт симуляции в ИТОГАХ ДНЯ (100% баланса в каждый сигнал) | 1 SOL |
| `narrative.enabled` / `minTokens` / `cooldownHours` | посты NARRATIVE KOL: включены, сколько токенов с одним словом, пауза | true / 3 / 6 ч |

Правило отбора ранних монет: **MC ≥ $17k И (токен ещё не мигрировал ИЛИ MC ≤ $60k)** —
то есть бот берёт либо bonding curve (до миграции), либо мигрировавшие, пока они дешевле $60k.

Меняешь файл прямо в GitHub (карандаш → Commit) — следующий запуск уже с новыми порогами.
Больше сигналов: ниже `minWallets`, `minSmartMoney`, `minOrganicPct`, `maxFreshWalletsPct`,
выше `maxRiskScore`. Меньше и качественнее — наоборот.

**Инфлюенсеры (KOL) и смарт-кошельки.** Пока `data/kol.json` пуст, бот опирается на
«смарт-кошельки» — ранних покупателей (первые `filters.earlyMinutes` минут) и выученные
`state.smart` (кошельки, бравшие рано те токены, что потом дали ≥ +100 %). Хочешь учитывать
конкретных KOL — добавь адреса: `node tools/add-kol.mjs <адрес> "decu"` (или вручную в
`data/kol.json`) и закоммить файл; тогда включается фильтр `filters.minKols`. В сообщении
видно, сколько китов/KOL/смарт-кошельков **держат**, а сколько **продают**.
Баннер `💎 СИЛЬНЫЙ СИГНАЛ` появляется, когда набралось ≥ 3 причины (KOL/смарт держат,
органика ≥ 60 %, свежих кошельков ≤ 15 %, риск ≤ 30/100) и хотя бы одни из них — KOL или
смарт-кошельки, которые держат.

**Итоги дня и PNL.** Каждый сигнал фиксирует MC на момент публикации (это «вход»). Дальше
каждый цикл бот обновляет живую карточку (текущий MC, PNL и максимум), а при выходе по
правилам `results.*` (время, откат от пика, обвал, новый сигнал) отправляет ИТОГ с PNL на
выходе и удаляет карточку. В 00:00 UTC публикуются ИТОГИ ДНЯ: сколько сигналов, плюсы/минусы,
винрейт, лучший/худший и симуляция «старт 1 SOL, 100 % баланса в каждый сигнал» — и сканирование
сразу продолжается, без остановки.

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
node --test test/risk.test.mjs test/format.test.mjs test/parsers.test.mjs test/tracker.test.mjs test/pipeline.test.mjs test/emoji.test.mjs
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
      metrics.mjs           👁 наблюдатели, киты/KOL/смарт (держат/продают), organic, профиль трейдеров, Social Heat, Flow, Sync
      narrative.mjs         поиск «горячего нарратива» (одно слово у нескольких токенов) → NARRATIVE KOL
      risk.mjs              объяснимый AI Risk Score v2 (14 факторов + пояснения) + риск рагпула; без «вердикта»
      format.mjs            рендер HTML: сигнал, живая карточка, ИТОГ, ИТОГИ ДНЯ, NARRATIVE KOL
      llm.mjs               «Итог ИИ» (Gemini, опционально)
    lib/emoji.mjs           Premium-эмодзи: <tg-emoji> из data/emoji.json + фолбэк на обычные символы
    content/pinned.mjs      тексты закреплённых справок (из docs/pinned/*.md)
    facts.mjs               рыночные метрики + проверка обязательных данных
    state.mjs               state/state.json (трекинг, публикации, квоты, signals, daySummary, smart, narratives)
    tracker.mjs             живая карточка, выход (время/трейлинг/обвал), ИТОГ, итоги дня UTC, чистка сообщений
    telegram.mjs            Bot API (sendMessage, editMessageText, deleteMessage, pinChatMessage) + tg-emoji
    pipeline.mjs            один цикл: трекер → фиды → фильтр → проверка → публикация → NARRATIVE KOL
    scan.mjs                точка входа: один цикл (scan/dry)
    run.mjs                 точка входа: 24/7 или loop (MAX_RUNTIME_MIN, коммит state)
    diagnose.mjs            проверка всех источников
  tools/
    dispatch.mjs            «будильник»: просит GitHub запустить workflow (scan/dry/diagnose/loop/emoji/pin/support)
    dispatch-hidden.vbs     запуск будильника без окна консоли (для Планировщика задач)
    add-kol.mjs             добавить/показать/удалить KOL-кошельки в data/kol.json
    emoji-ids.mjs           собрать custom_emoji_id паков → data/emoji.json (mode=emoji)
    post-pinned.mjs         отправить и закрепить справки в канале → data/pinned.json (mode=pin)
  data/
    settings.json           пороги фильтров, киты, квоты, окна оценки, results, narrative
    kol.json                список KOL-кошельков (ручной)
    discover.json           токены Discover Axiom (ручной)
    emoji.json              карта Premium-эмодзи (заполняется mode=emoji)
    pinned.json             id закреплённых сообщений (заполняется mode=pin)
  support-bot/              бот поддержки + тикеты (bot.js, package.json, .env.example)
  docs/                     лендинг Mini App для GitHub Pages (index.html, style.css, app.js, pinned/*.md)
  state/                    состояние бота (коммитится workflow)
  test/                     52 юнит-теста (risk / format / парсеры / трекер / pipeline / emoji)
  .github/workflows/scan.yml        cron + ручной запуск; по расписанию — loop-режим
  .github/workflows/support-bot.yml cron + ручной запуск бота поддержки
```

Цикл:
1. **Трекер** — обновляет живую карточку (текущий MC/PNL/максимум), закрывает сделки (время/трейлинг/обвал),
   отправляет ИТОГ и удаляет карточку; в 00:00 UTC публикует ИТОГИ ДНЯ и чистит сообщения дня.
2. **Фиды кандидатов** — новые пулы GeckoTerminal, трендовые пулы, boosts/profiles DexScreener.
   Все новые минты попадают в `state.tracked` с временем создания.
3. **Быстрый фильтр** — батч DexScreener (30 адресов за запрос): MC-коридор (17k…60k/кривая),
   ликвидность, Liq/MC, объём 5 мин. Кандидаты проверяются в «корзинах» возраста: 15, 45, 90, 180, 360, 480 мин.
4. **Глубокая проверка** — pump.fun (детали кривой), RugCheck (холдеры, топ-10, инсайдеры, LP),
   сделки (киты, KOL, organic, 👁, профиль кошельков, смарт-кошельки), свежесть кошельков (RPC),
   Social Heat / On-chain Flow / Sync.
5. **AI Risk Score** — детерминированная модель, показывает факторы и баллы.
6. **Фильтры + квоты** — публикуем, только если все пороги пройдены и есть все обязательные данные.
7. **Публикация** — новый сигнал уходит в Telegram живой карточкой (один пост на минт: дедуп
   `postedRecently`), при горячем нарративе вместо обычного сигнала уходит **NARRATIVE KOL**.
8. **Состояние** — `state/state.json` коммитится в `main` через GitHub REST API (`src/statecommit.mjs`):
   в loop — после каждого цикла, в конце запуска — шаг `Save state` (`node src/state-push.mjs`).
   Git-фолбэк — с явным `user.*` (без него `pull --rebase --autostash` падает). Поэтому внешние
   коммиты (документы, настройки) больше не блокируют запись state.

---

## 5. Честность и ограничения (что важно знать)

- **Ничего не выдумывается.** Нет данных — `n/a`. Нет обязательной метрики (киты, холдеры, топ-10,
  MC, ликвидность, возраст) — сигнал не уходит.
- **AI Risk Score — не нейросеть, а объяснимая формула** (14 факторов, веса в `src/analysis/risk.mjs`).
  «ИИ» здесь в смысле «автоматическая оценка по фактам»; если задать `GEMINI_API_KEY`, добавляется
  одна фраза от Gemini, но оценка всё равно считается формулой.
- **X/Twitter.** Бесплатного поиска постов у X нет (API платный). Social Heat считается по измеримым
  сигналам: boosts DexScreener + комментарии pump.fun + наличие соцсетей. Настоящие твиты — только
  с платным X API, это уже не «0 рублей».
- **Axiom Discover.** Публичного бесплатного API нет — `data/discover.json` вручную (или сессия, §8).
- **👁 наблюдают** — уникальные торгующие кошельки за 5 минут, а не просмотры страницы Axiom.
- **Инфлюенсеры** — это кошельки из `data/kol.json` (ведётся вручную, `tools/add-kol.mjs`). Бесплатного
  списка KOL (как в Axiom) нет, поэтому по умолчанию бот опирается на «смарт-кошельки» — ранних крупных
  покупателей, которые не продали, — и на самообучение: `state.smart` (кошельки, покупавшие рано в
  токенах, которые потом дали ≥ +100%).
- **Свежие кошельки** — прокси через Solana RPC (`getSignaturesForAddress`, до 100 подписей на кошелёк,
  выборка до 6 крупнейших покупателей). Если RPC не ответил — метрика `n/a`, фильтр не применяется.
- **NARRATIVE KOL** — эвристика по словам в тикерах/названиях токенов из трендов и бустов.
  Настоящий X/Twitter-стрим недоступен (API платный), поэтому это «движ темы», а не твиты.
- **PNL** считается по MC: «вход» = MC на момент публикации, «максимум» = максимальный MC, который бот
  увидел за время сделки (цикл 10 мин), «выход» = MC в момент закрытия по правилам `results.*`.
  В ИТОГ попадает PNL на выходе, в ИТОГАХ ДНЯ — симуляция «100 % баланса в каждый сигнал», а не
  реальная сделка; проскальзывание и комиссии не учитываются.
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

## 8. Бот поддержки, Mini App, справки и Premium-эмодзи

### Бот поддержки (`support-bot/bot.js`, workflow **Support bot**)
- Отдельный workflow `.github/workflows/support-bot.yml`: `cron: "*/10 * * * *"` + ручной запуск,
  concurrency `chain-radar-support` (не мешает сканеру), цикл до 345 минут (`SUPPORT_MAX_RUNTIME_MIN`).
- Тот же токен бота (`BOT_TOKEN` ← секрет `TELEGRAM_BOT_TOKEN`), админы — секрет
  `TELEGRAM_ADMIN_IDS` (id через запятую, например `6243194958`).
- Что умеет: `/start`-меню, VIP-алерт, кнопка **Mini App** (открывает `WEBAPP_URL`), тикеты
  пользователей уходят админам, админ отвечает **Reply** на сообщение тикета — ответ приходит
  пользователю. Если бот перезапускался и маппинг тикета потерян, на Reply админ получает
  подсказку «Тикет устарел (бот перезапускался) — попроси пользователя написать заново».
- `PERSIST_DATA=1` (локально) — хранит тикеты в `data.json`; в Actions `PERSIST_DATA=0`,
  данные не коммитятся (тикеты живут в пределах сессии).
- Запуск вручную: `node tools/dispatch.mjs support` или Actions → **Support bot** → Run workflow.

### Mini App (GitHub Pages)
- Лендинг лежит в `docs/` (`index.html`, `style.css`, `app.js`), раскладывается Pages:
  Settings → Pages → Source: **Deploy from a branch** → `main` / `/docs`.
- URL: https://amin228822.github.io/sniper-signals/ — он же `WEBAPP_URL` в workflow и
  в кнопке бота.
- Тексты справок — `docs/pinned/{howto,glossary,risk,day}.md` (их же отправляет `mode=pin`).

### Закреплённые справки (`mode=pin`, `tools/post-pinned.mjs`)
- Отправляет 4 поста и закрепляет их в канале (`pinChatMessage`), id пишет в `data/pinned.json`.
- Идемпотентно: повторный запуск ничего не дублирует; `node tools/post-pinned.mjs howto --force`
  переотправит конкретный пост.

### Premium-эмодзи (`mode=emoji`, `tools/emoji-ids.mjs`)
- Собирает `custom_emoji_id` из паков Telegram Premium (`EMOJI_SET` или встроенный список
  `alegquin60, BloodyFontEmoji, vector_icons_by_fStikBot, AnimatedActions, NewsEmoji, PhanesEmojiPack`)
  и пишет `data/emoji.json` (в Actions — коммит через API).
- При отправке сообщений эмодзи подменяются на `<tg-emoji emoji-id="…">`; если Telegram
  отклонил разметку — сообщение автоматически уходит с обычными символами.

---

## 9. Дисклеймер

Бот публикует только проверяемые цифры из открытых источников и алгоритмическую оценку риска.
Это не инвестиционная рекомендация: мемкоины на pump.fun теряют деньги в большинстве случаев.




