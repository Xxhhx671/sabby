# sabby.run — Railway

Сайт на Node.js + встроенный SQLite (`node:sqlite`), без внешних зависимостей.
Пароли хранятся как scrypt-хеши, сессии — в HttpOnly-cookie `sid`.

## Деплой на Railway

1. Загрузите проект в репозиторий GitHub и подключите репозиторий в Railway
   (или задеплойте папку через Railway CLI: `railway up`).
2. Railway соберёт проект по `Dockerfile`. Порт берётся из `PORT`, переменная
   уже задана в `Dockerfile` (Railway также подставляет свой `PORT`).
3. **Обязательно добавьте Volume** и смонтируйте его в `/data`:
   - в сервисе → вкладка **Volumes** → **Add Volume**;
   - Mount Path: `/data`.
   База данных хранится в `/data/sabby.db`. Без Volume данные исчезнут при
   передеплое.
4. Проверьте переменные окружения:
   - `DATA_DIR=/data` (уже задано в Dockerfile; можно не дублировать);
   - `PORT` Railway задаёт сам.
5. **Первая регистрация:** откройте сайт, нажмите «Регистрация», введите ник
   `owner` — инвайт-код для самого первого owner не нужен. После этого ник
   `owner` закреплён и изменить его нельзя.
6. Войдите как `owner` → «Личный кабинет» → вкладка **Админ**. Там можно
   создавать инвайт-коды (1–10 за раз), копировать и удалять неиспользованные.
7. Все остальные пользователи регистрируются только с инвайт-кодом (поле под
   паролем). Код одноразовый. Вход в аккаунт выполняется по почте и паролю —
   инвайт при входе не нужен.

## Локальный запуск

```bash
node server.js
```

Откройте `http://localhost:3000`. База по умолчанию создаётся в `./data/sabby.db`.

## API

- `POST /api/auth/register` — `{ nick, email, password, inviteCode }`
- `POST /api/auth/login` — `{ email, password }`
- `POST /api/auth/logout`
- `GET /api/auth/me`
- `GET/PATCH /api/account`
- `POST /api/account/password`
- `POST /api/orders` — `{ productId: "cs2", qty }`
- `GET/POST /api/admin/invites` — только owner (`{ count }`)
- `DELETE /api/admin/invites/:code` — только owner
