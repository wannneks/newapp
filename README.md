# Искры — мини-апп «копилка привычек» для Telegram

Рабочий MVP: ежедневные задания + серия + искры + магазин за Telegram Stars + рефералка + заявка на выплату в TON (ручная обработка).

## Стек

- Фронтенд: React + Vite + безопасная обёртка над `window.Telegram.WebApp` (`web/src/tg.js`) — не падает, если `telegram.org` недоступен
- Бэкенд: Node.js 24 (`node:http` + встроенный `node:sqlite`), **ноль runtime-зависимостей**
- Платежи: Telegram Stars (`XTR`) через Bot API (`createInvoiceLink` + вебхук)
- TON: заявка на выплату (`/api/redeem`), реальная отправка — вручную в MVP

## Что уже работает

- Авторизация через Telegram `initData` (HMAC-проверка, срок жизни)
- Ежедневные задания (чекин, спорт, учёба, статья) — награды один раз в день
- Викторина дня (8 вопросов, ротация по дате, награда только за верный ответ)
- Серия: инкремент, сброс, бонус-«заморозка» за Stars (автосписание при 1 пропуске)
- Буст ×2 на 24 часа за Stars
- Магазин и оплата Stars через `openInvoice` + выдача товара по вебхуку идемпотентно
- Рефералка: `ref_<id>`, бонусы после первого чекина приглашённого
- Кнопка шаринга в Telegram
- Заявка на вывод TON: порог 500 искр и серия 14 дней

## Экономика (в коде)

| Параметр | Значение |
|---|---|
| Чекин | 10 искр |
| Спорт / учёба | 15 искр |
| Статья | 20 искр |
| Викторина | 25 искр |
| Заморозка серии | 25 ⭐ |
| Буст ×2 (24 ч) | 30 ⭐ |
| Реферал | +50 пригласившему, +25 приглашённому |
| Вывод TON | 500 искр = 0.5 TON, нужна серия 14 дней |

Максимум без буста: ~60 искр/день. Искры нельзя купить — только заработать.

## Быстрый старт (локально)

Нужен Node.js 24+ и npm (идёт вместе с Node).

```bash
npm install
cp .env.example .env   # заполнить BOT_TOKEN и остальное
npm run build
npm start              # http://localhost:8080
```

Для локального теста без Telegram:

```bash
# .env
DEV_AUTH=1
```

Открыть `http://localhost:8080/?dev=12345` — пользователь с id 12345. **В продакшене DEV_AUTH=0.**

## Подключение Telegram

1. `@BotFather` → `/newbot` → получить токен → `BOT_TOKEN`.
2. `/newapp` (Mini App) или Menu Button → URL приложения на HTTPS (например `https://example.com`).
3. Вписать `WEBHOOK_SECRET` (любая строка), `BOT_USERNAME` бота, `APP_NAME` (короткое имя Mini App).
4. Установить вебхук:

```bash
curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com/api/telegram/webhook","secret_token":"<WEBHOOK_SECRET>","allowed_updates":["message","pre_checkout_query"]}'
```

5. Деплой на HTTPS (Vercel/сервер/VPS). Mini App обязан работать по HTTPS.

## Деплой через Docker

```bash
docker build -t sparks-app .
docker run -d --name sparks -p 8080:8080 \
  --env-file .env -v sparks-data:/data sparks-app
```

База лежит в volume `/data/data.sqlite`. Перед запуском `WEBAPP_URL` не нужен — Telegram сам передаёт `initData` в мини-апп.

## Структура

```
server/index.js      API + БД + вебхук + раздача статики
web/src/App.jsx      экраны: Задания / Магазин / Сезон
web/src/api.js       fetch с initData
vite.config.js       сборка в ./public
Dockerfile           образ для VPS
.env.example         все переменные
```

## API (все кроме webhook требуют `Authorization: tma <initData>`)

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/api/state?start=ref_<id>` | профиль, задания, викторина, магазин, рефералка |
| POST | `/api/action` | `{kind}` — задание; `{kind:"quiz",option:i}` — викторина |
| POST | `/api/invoice` | `{item}` → ссылка на оплату Stars |
| POST | `/api/redeem` | `{asset:"ton"}` — заявка на выплату |
| POST | `/api/telegram/webhook` | платежи Stars (секрет в заголовке) |
| GET | `/api/health` | проверка живости |

## Ограничения MVP (честно покупателю)

- TON-выплата ручная: заявки копятся в таблице `redemptions`, автоматической отправки нет.
- Нет rewarded-рекламы и Telegram Ads (нужен отдельный партнёрский доступ).
- Нет общего «командного сериала» с другом — только бонусы за реферала.
- Нет возвратов Stars через `refundStarPayment` — для приёмки у Telegram стоит добавить.
- Пароль/seed-фразу не храним и не спрашиваем; криптоопераций с кошельком пользователя нет.

## Проверка перед сдачей

- `DEV_AUTH=1` → `/api/state`, задания, повторная награда (409), викторина, `/api/redeem` (403 до вехи), реферальный бонус после чекина
- В Telegram: `openInvoice` для «Заморозки» и «Буста», проверка выдачи после оплаты
