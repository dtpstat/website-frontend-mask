// Сборка dist/: rm dist, tsc, копирует статику из pages/, обновляет maps-config.js.
// dist/maps-config.js — конфиг развёртывания (ключи карт, origin бэкенда): правится
// на месте без пересборки, сборка его не перетирает; пересоздать из .env — npm run config.
// Запуск: npm run build  (= node --env-file=.env scripts/build.mjs)
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const dist = join(root, "dist");
const pages = join(root, "pages");
const config = join(dist, "maps-config.js");

// Конфиг из .env: подключается в html до app.js, задаёт
// window.YANDEX_MAPS_KEY / window.MAPBOX_ACCESS_TOKEN / window.API_ORIGIN /
// window.HERE_AUTOSUGGEST_KEY
const mapsConfig = () =>
  "window.YANDEX_MAPS_KEY=" + JSON.stringify(process.env.YANDEX_MAPS_KEY || "") + ";" +
  "window.MAPBOX_ACCESS_TOKEN=" + JSON.stringify(process.env.MAPBOX_ACCESS_TOKEN || "") + ";" +
  "window.API_ORIGIN=" + JSON.stringify(process.env.API_ORIGIN || "") + ";" +
  "window.HERE_AUTOSUGGEST_KEY=" + JSON.stringify(process.env.HERE_AUTOSUGGEST_KEY || "") + ";";

// npm run config — пересоздать только конфиг из .env, статику не трогать
if (process.argv.includes("--config-only")) {
  mkdirSync(dist, { recursive: true });
  writeFileSync(config, mapsConfig());
  console.log("dist/maps-config.js пересоздан из .env");
  process.exit(0);
}

// Конфиг переживает пересборку: существующий сохраняется, новый создаётся только на пустом dist
const kept = existsSync(config) ? readFileSync(config, "utf8") : null;
rmSync(dist, { recursive: true, force: true });
const tsc = spawnSync("tsc", { stdio: "inherit" });
if (tsc.status) process.exit(tsc.status);
mkdirSync(dist, { recursive: true });
// pages/main/* — главная карта, ложится в корень dist (index.html, styles.css, mapbox.css);
// остальные каталоги pages/<name> — подстраницы, копируются целиком как dist/<name>
for (const name of readdirSync(pages)) {
  if (name === "main") cpSync(join(pages, "main"), dist, { recursive: true });
  else cpSync(join(pages, name), join(dist, name), { recursive: true });
}

// Живые цифры сбора. Источник правды — WP-сайт (dtp-stat.ru: админка/env/api темы);
// статические страницы фронтенда держали цифры из макета, и они разъезжались с
// «Поддержать проект» (DTP, декабрь 2026). WP не доехался — собираем с прежними
// цифрами: сборка из-за копирайтера не блокируется
async function fetchFund() {
  try {
    const response = await fetch("https://dtp-stat.ru/donate/", { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return null;
    // WP пишет неразрывные пробелы сущностями — сводим к обычным, чтобы матчились и цифры
    const html = (await response.text()).replace(/&nbsp;/gi, " ");
    const raised = html.match(/Собрано:\s*([\d\s ]+)\s*₽\s*из\s*([\d\s ]+)\s*₽/);
    const days = html.match(/До конца сбора\s*([^<]{1,40})</);
    const pct = html.match(/--fund-pct:\s*([\d.]+)%/);
    if (!raised) return null;
    const clean = (value) => value.replace(/[\s ]+/g, " ").trim();
    return {
      raised: clean(raised[1]),
      goal: clean(raised[2]),
      days: days ? `До конца сбора ${clean(days[1])}` : null,
      pct: pct ? pct[1] : null,
    };
  } catch {
    return null;
  }
}

function applyFund(html, fund) {
  // Глобально: подписи сбора повторяются в футере и мобильных блоках страницы
  let out = html.replace(/Собрано:[^<]*₽[^<]*из[^<]*₽/g, `Собрано: ${fund.raised} ₽ из ${fund.goal} ₽`);
  if (fund.days) out = out.replace(/До конца сбора[^<]*/g, fund.days);
  // Ширина шкалы мобильного меню (menu.ts) читает переменную; в страницах без
  // переменной остаётся прежнее значение по умолчанию
  if (fund.pct) out = out.replace("</head>", `<style>:root{--dtp-fund-pct:${fund.pct}%}</style></head>`);
  return out;
}

// Версии внутренним импортам модулей. Раздающий сервер держит их в кэше годами,
// а URL импортов без версий: после деплоя возвращающиеся посетители получают
// вперемешку старые и новые файлы — модули не линкуются, приложение не стартует
// (loadFilters уезжал так в октябре). Штамп сборки в query рвёт кэш ровно на деплой
const stamp = `b${Date.now().toString(36)}`;
let importHits = 0;
for (const file of readdirSync(join(dist, "main"))) {
  if (!file.endsWith(".js")) continue;
  const path = join(dist, "main", file);
  const source = readFileSync(path, "utf8");
  const updated = source.replace(/from "(\.\/[a-z]+\.js)"/g, (match, target) => { importHits += 1; return `from "${target}?v=${stamp}"`; });
  if (updated !== source) writeFileSync(path, updated);
}

if (kept !== null) {
  writeFileSync(config, kept);
  console.log(`dist assembled (maps-config.js сохранён; пересоздать из .env — npm run config)`);
} else {
  writeFileSync(config, mapsConfig());
  console.log("dist assembled");
}
const fund = await fetchFund();
if (fund) {
  let fundHits = 0;
  for (const name of readdirSync(join(dist))) {
    const path = join(dist, name, "index.html");
    if (!existsSync(path)) continue;
    const html = readFileSync(path, "utf8");
    if (!/Собрано:/.test(html)) continue;
    writeFileSync(path, applyFund(html, fund));
    fundHits += 1;
  }
  console.log(`цифры сбора с dtp-stat.ru: ${fund.raised} из ${fund.goal} ₽, шкала ${fund.pct ?? "—"}% (${fundHits} страниц)`);
} else {
  console.log("цифры сбора: dtp-stat.ru недоступен, в страницах значения из репо");
}
console.log(`импортам проставлен ?v=${stamp} (${importHits} связок)`);
