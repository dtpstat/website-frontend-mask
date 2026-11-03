# AGENTS.md

## Прод

- Сайт и API живут на **https://new.dtp-stat.ru** — API под путями `/api/*` того же домена
  (фронт при пустом `API_ORIGIN` бьёт в `/api` своего origin, см. `src/main/context.ts`).
- Бэкенд-репозиторий: `/home/ilya/code/dtpstat/dtpstat-map` (Express + TS, systemd-user юнит
  `dtpstat-api` на dell, порт 3100; локально API — `http://127.0.0.1:3100/api`).
- Прод-бэкенд может отставать от локального кода: на момент 2026-11-03 `GET /api/geom/search`
  там не задеплоен (неизвестные `/api/*` пути отдают HTML спы — фронт ловит пустой список,
  не ошибку). Проверять live-пробой перед тем, как считать эндпоинт доступным на проде.
