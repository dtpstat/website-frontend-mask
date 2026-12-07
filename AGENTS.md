# AGENTS.md

## Прод

- Сайт и API живут на **https://new.dtp-stat.ru** — API под путями `/api/*` того же домена
  (фронт при пустом `API_ORIGIN` бьёт в `/api` своего origin, см. `src/main/context.ts`).
- Бэкенд-репозиторий: `/home/ilya/code/dtpstat/dtpstat-map` (Express + TS, systemd-user юнит
  `dtpstat-api` на dell, порт 3100; локально API — `http://127.0.0.1:3100/api`).
- База — копия прода на хосте **debian** (`ssh debian`): Postgres 18, `dtpstat`;
  `DB_HOST=100.78.31.21` в `.env.local` бэкенда — это его Tailscale-адрес.
- Прод-бэкенд может отставать от локального кода: на момент 2026-11-03 `GET /api/geom/search`
  там не задеплоен (неизвестные `/api/*` пути отдают HTML спы — фронт ловит пустой список,
  не ошибку). Проверять live-пробой перед тем, как считать эндпоинт доступным на проде.

## Стейдж

- **Бэкенд стейджа: https://dtpstat.7190805.xyz** — ingress туннеля dell → `127.0.0.1:8080`,
  где крутится caddy (systemd-user юнит `dtpstat-web`, конфиг `~/apps/dtpstat-web/Caddyfile`),
  всё проксируется на API `127.0.0.1:3100`. CORS открыт на самом бэкенде (`*` по умолчанию).
- **Фронтенд стейджа: https://dtpstat-pages-stage.pages.dev** — Cloudflare Pages проект
  `dtpstat-pages-stage` (создан 2026-11-03 с `wrangler pages project create --force`).
  Деплой: `API_ORIGIN=https://dtpstat.7190805.xyz` в `.env` → `npm run build` →
  `npx wrangler pages deploy dist --project-name dtpstat-pages-stage --branch main`.
  Признак делегации на Workers-Pages с ошибкой — пересоздавать проект не нужно, деплой
  обычной командой проходит напрямую.
- В worktree `.env` настроен под стейдж (ключи карт те же, что в прод-сборке); в основном
  чекауте `website-frontend-mask/.env` — продовый (`API_ORIGIN=https://new.dtp-stat.ru`).

