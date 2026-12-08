// Конвейер данных: renderMapData/loadMapData/loadFilters, гейт дэшборда, режим тепло/точки

import { $, state, api, apiFetch, regionCache, dataRange, emTypeNames, lastRender, regionIndex, regionName, EMPTY_HEAT, setStatus, countsWait, countsPending, actions, mapQuery } from "./context.js";
import { t, number } from "./i18n.js";
import { period } from "./dates.js";
import { serverQuery, renderAdvancedFilters, refreshCascade, enrichFilters, filteredPoints, geoSelectionNames, serverSections, serverSectionLabels, maskFeatures, intervalFields } from "./filters.js";
import { resolveRegionAt, applyPlace, updateTerritoryCard, selectRegion, syncRegionFields } from "./territory.js";
import { pointItems, contains } from "./popups.js";
import { renderLeaflet, renderYandex, renderMapbox, renderHeatControls, currentView, heatZoomMax, heatInView } from "./maps.js";
import { consumeLinkedPopup } from "./deeplink.js";
import { renderChart } from "./chart.js";
import { updateCenterMark } from "./centermark.js";

// Ниже зума 6 территория не определяется (minZoomForHeatmap старого сайта), вне субъектов
// РФ её тоже нет: карточка «Статистика» и график скрыты целиком. Глобальный [hidden] с
// !important (styles.css) бьёт все репозиции карточки; закреплённая территория гейт не проходит
const dashboardMinZoom = 6;
function applyDashboardGate() {
  const hidden = !state.territory && (currentView().zoom < dashboardMinZoom || state.outsideRegions);
  $("#statistics").hidden = hidden;
  $("#chart").hidden = hidden || !state.chartOpen;
  // Метка центра живёт тем же гейтом, но не при замке: под замком место под центром
  // не ищется — точке в центре больше нечего подсказывать
  updateCenterMark(!hidden && !state.territory);
}
// Мгновенная смена режима «тепло/точки» при пересечении порога зума —
// не дожидаясь отложенной догрузки данных; заодно применяется гейт дэшборда
function applyHeatMode() {
  const heatVisible = currentView().zoom < heatZoomMax;
  if (heatVisible !== lastRender.heatVisible) renderMapData(currentView());
  applyDashboardGate();
}
function renderMapData(view) {
  const filtered = filteredPoints();
  state.items = filtered;
  // Счётчики, график и слои — по месту из карточки (округ/район; под замком —
  // закреплённое место, лукап выключен и ход карты его не меняет). Ещё одно исключение —
  // отмеченное место ДТП: контекст счётчиков само место фильтра (клип по месту под
  // центром обнулил бы карточку — см. geoSelectionNames)
  const geo = geoSelectionNames();
  // Место чужое набору, пока его субъект не совпал с регионом данных: точки соседнего
  // региона уже приехали, место ещё летит старое — клип по нему даст ложный ноль.
  // Отмеченное место ДТП (geo) считает само себя и клипу не подчиняется; место без
  // региона (уровень субъекта) легитимно считает весь набор
  state.placeAlien = !geo.length && !!state.place && state.place.region !== null && state.place.region !== state.dataRegion;
  const counted = geo.length ? filtered : applyPlace(filtered);
  // Слои показывают тот же набор, что и статистика: точки и тепло — только внутри
  // места, снаружи его добирает вуаль. Пока место чужое набору, клип по старому
  // месту почти пуст — карта под «—» счётчиков честно пустая
  const visible = [];
  for (const item of counted) if (contains(view.bounds, item.point)) visible.push(item);
  // «—» вместо чисел: старт (набор ещё ни разу не приходил), едут новые данные или
  // к готовому набору едет место (старое место по новому набору = ложный ноль);
  // пульс горит всё время ожидания
  const pending = countsWait() || !state.rawItemsKey;
  $("#statistics").classList.toggle("counts-loading", countsWait());
  if (pending) countsPending();
  else {
    $("#count").textContent = number().format(counted.length);
    $("#injured").textContent = number().format(counted.reduce((sum, item) => sum + Number(item.injured || 0), 0));
    $("#dead").textContent = number().format(counted.reduce((sum, item) => sum + Number(item.dead || 0), 0));
  }
  if (!$("#chart").hidden) renderChart();
  // На отдалении плотность читается только теплом (точек сотни тысяч), вблизи —
  // точки-маркеры: поверх точек плотность не читается
  const heatVisible = view.zoom < heatZoomMax;
  const heatPoints = heatVisible ? heatInView(counted, view) : EMPTY_HEAT;
  // Слои переприсовываются только у активного клиента — остальные догонят при переключении
  Object.assign(lastRender, { visible, heatPoints, heatVisible });
  renderHeatControls();
  if (state.mapClient === "leaflet") renderLeaflet(visible, heatPoints, heatVisible);
  else if (state.mapClient === "yandex") renderYandex(visible, heatPoints, heatVisible);
  else renderMapbox(visible, heatPoints, heatVisible);
  consumeLinkedPopup();
  // Заголовок карточки называет то, что посчитано, — место счётчиков; когда места нет
  // (подпись скрыта или ещё едет) — субъект данных. Второй строкой серым уезжает регион
  // данных (округ/район — часть субъекта), родитель-страна с уровня подписи — третья
  const name = geo.length ? geo.join(", ") : state.place?.name ?? state.territory?.name ?? regionName(state.dataRegion);
  $("#region-name").textContent = name || t("allRegions");
  const region = state.territory?.name ?? regionName(state.dataRegion);
  const plateNode = ($("#region-plate") as HTMLElement);
  plateNode.textContent = region || "";
  plateNode.hidden = !region || region === name;
  setStatus(pending ? t("loadingMap") : `${number().format(counted.length)} ${t("accidents").toLowerCase()}${name ? ` — ${name}` : ""}`);
}
// Перерисовка текущим видом: место из карточки доехало позже данных (geom отвечает
// медленнее точек) — счётчики и график пересчитываются без нового запроса
function refreshRender() {
  applyDashboardGate();
  renderMapData(currentView());
}

// Период сначала пробуем одним запросом: бэкенд с поднятыми лимитами
// (MAXIMUM_DATE_INTERVAL_DAYS / MAXIMUM_ROWS, env, 0 отключает проверку) отвечает
// одним сканом БД без всякой нарезки. Отказ именно в размере периода — 400
// «no more than N days» или 413 по строкам — откатывает к нарезке на календарные
// годы (см. dateSlices), так что фронт не обязан знать лимиты конкретной выкатки:
// на проде с дефолтными 366 днями период «за всё время» платит один быстрый 400
// и едет кусками, на выкатке с поднятыми лимитами куски исчезают сами
function pointsQuery(from: string, till: string, regionKey: string, server: URLSearchParams): URLSearchParams {
  const query = new URLSearchParams({ DATE_TIME_FROM:`${from}T00:00:00`, DATE_TIME_TO:`${till}T23:59:59`, REGION: regionKey });
  server.forEach((value, key) => query.append(key, value));
  return query;
}

function isPeriodRejection(status: number, body: string): boolean {
  return status === 413 || (status === 400 && /no more than \d+ days/.test(body));
}

// Нарезка на календарные годы: границы исходного периода сохраняются точно (первый
// кусок от start, последний до end), годы между — целиком, каждый кусок заведомо
// укладывается в самые строгие лимиты периода
function dateSlices(start: string, end: string): [string, string][] {
  const first = Number(start.slice(0, 4)), last = Number(end.slice(0, 4));
  if (first === last) return [[start, end]];
  const slices: [string, string][] = [];
  for (let year = first; year <= last; year++) slices.push([year === first ? start : `${year}-01-01`, year === last ? end : `${year}-12-31`]);
  return slices;
}

// Сигнал с таймаутом для одиночной попытки: наружный abort (пользователь ушёл)
// пробрасывается внутрь, свой таймер гасится по завершении. AbortSignal.any не
// берём — он моложе остального кода по совместимости
function withTimeout(signal: AbortSignal, ms: number): { signal: AbortSignal; done: () => void } {
  const inner = new AbortController();
  const timer = setTimeout(() => inner.abort(), ms);
  const onAbort = () => inner.abort();
  signal.addEventListener("abort", onAbort);
  return {
    signal: inner.signal,
    done: () => { clearTimeout(timer); signal.removeEventListener("abort", onAbort); },
  };
}

// Одиночная попытка живёт недолго: ответ, который не уложился в 15 секунд, почти
// наверняка не влезает и в statement_timeout бэкенда (проверено 07.12.2026:
// «Москва за всё время» одним запросом = 500 ровно на 60-й секунде) — не ждём его,
// откатываемся к кускам, каждый из которых заведомо короткий
const singlePointsTimeout = 15000;

// Параллельность кусков ограничена экспортным лимитом бэкенда
// (RATE_LIMIT_EXPORT_CONCURRENT_IP, по умолчанию 4): период «за всё время» — это
// до 12 кусков, и без пула лишние получают 429, причём ответ лимитера уходит
// без CORS-заголовков — браузер показывает «Failed to fetch», и весь набор
// считался несостоявшимся (декабрь 2026: «за всё время» не работало). Лишние
// куски стоят в очереди пула; отдельный 429 — пауза по Retry-After и повтор
const pointsConcurrency = 4;

// Запрос точек с повтором на 429 и на сетевой сбой. Сетевой сбой — не только
// обрыв: 429 лимитера уходит без CORS-заголовков (фикс бэкенда ещё не на проде),
// и браузер не даёт такой ответ увидеть — fetch бросает «Failed to fetch» с
// тем же жестом, что и настоящий отказ сети. Пул стоит вплотную к лимиту
// конкурентности сервера, поэтому на стыках кусков такой 429 случается сам по
// себе: слот освобождается по finish на сервере чуть позже, чем клиент
// запускает следующий кусок. Пауза и повтор — слоты освобождаются за секунды
async function fetchPoints(query: URLSearchParams, signal: AbortSignal, attempts = 4): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    let response: Response;
    try {
      response = await apiFetch(`${api}/dtp/points?${query}`, { signal });
    } catch (error) {
      // abort наружного сигнала (новая загрузка, уход со страницы) — наверх сразу,
      // повторять чужой abort нельзя
      if (signal.aborted || attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000 + Math.round(Math.random() * 500)));
      continue;
    }
    if (response.status !== 429 || attempt >= attempts || signal.aborted) return response;
    // Retry-After приходит секундами; добавляем сверху, чтобы не попасть в тот же бакет
    await new Promise((resolve) => setTimeout(resolve, (Number(response.headers.get("retry-after")) || 1) * 1000 + 250));
  }
}

async function fetchPointsItems(query: URLSearchParams, signal: AbortSignal): Promise<any[]> {
  const response = await fetchPoints(query, signal);
  if (!response.ok) throw new Error("API unavailable");
  return pointItems(await response.json());
}

// map с ограничением параллельности: воркеров не больше limit, каждый берёт следующий
// индекс — результаты ложатся по своим местам, порядок как у Promise.all
async function mapPool<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) { const index = cursor++; results[index] = await run(items[index]); }
  }));
  return results;
}

async function loadMapData() {
  const { start, end } = period();
  if (!start || !end || end < start) return;
  // Ниже зума дэшборда данных нет и карточка скрыта — запрос не нужен
  if (!state.territory && currentView().zoom < dashboardMinZoom) { applyDashboardGate(); return; }
  state.abort?.abort();
  const controller = state.abort = new AbortController(), loadId = ++state.dataLoadId, view = currentView();
  // Счётчики — «—» с пульсом с первого кадра загрузки: пока едет лукап региона (и вообще
  // до выдачи запроса точек) renderMapData из любого триггера — пан, доехавшее место,
  // смена тепло/точки — не должен красить числа чужого набора. Кэш-хит возвращает числа
  // в тех же микротиках, без вспышки
  state.loadingId = loadId;
  countsPending();
  setStatus(t("loadingMap"));
  try {
    const server = serverQuery();
    const bucketKey = `${start}|${end}|${server.toString()}`;
    // Держим один активный бакет: смена периода/серверных фильтров даёт новый ключ
    if (!regionCache.has(bucketKey)) regionCache.clear();
    const bucket = regionCache.get(bucketKey) ?? new Map<string, any[]>();
    regionCache.set(bucketKey, bucket);
    // REGION = закреплённая территория, иначе реальный субъект под якорем — центром
    // видимой карты, без боковой панели (view.probe) — по границам OSM
    // (resolveRegionAt, geom level 4): грубые полигоны regions.geojson остались
    // только фолбэком на случай сбоя лукапа. id = параметру REGION. Кэш по региону:
    // пан внутри региона — ноль запросов, переезд в соседний — ровно один.
    // Длинный период — параллельными кусками-годами (см. dateSlices)
    const regionId = state.territory ? state.territory.id : await resolveRegionAt(view.probe.latitude, view.probe.longitude);
    if (state.dataLoadId !== loadId) return;
    const cacheKey = String(regionId ?? "none");
    state.dataRegion = regionId;
    state.outsideRegions = regionId === null;
    syncRegionFields(); // регион под центром сменился — поле «Регион» переезжает вместе с картой
    // Каскад «Место ДТП» живёт под тем же эффективным регионом: смена региона данных
    // перезагружает его словарь и сбрасывает устаревший выбор (как при смене замка).
    // На неизменном регионе — дешёвый no-op по подписям; наружу не ждём
    refreshCascade();
    if (!bucket.has(cacheKey)) {
      $("#chart-period").textContent = `${t("forPeriod")}: ${start} — ${end}`;
      if (regionId === null) bucket.set(cacheKey, []); // центр вне субъектов РФ — запрос не нужен
      else {
        // Один запрос на весь период; режем на куски, если бэкенд сам отказал в
        // размере периода (400 «no more than N days» / 413) или попытка пережила
        // наш таймаут. Куски не пересекаются — сливаем без дедупликации; любой
        // кусок сорвался — весь набор не приехал (catch ниже покажет недоступность)
        const sliceParts = () => mapPool(dateSlices(start, end), pointsConcurrency, async ([from, till]) =>
          fetchPointsItems(pointsQuery(from, till, cacheKey, server), controller.signal));
        const attempt = withTimeout(controller.signal, singlePointsTimeout);
        let whole: Response | null = null;
        try {
          whole = await fetchPoints(pointsQuery(start, end, cacheKey, server), attempt.signal);
        } catch (error) {
          if (controller.signal.aborted) throw error; // пользователь ушёл — наверх
          // свой таймаут — попытка не удалась, едем кусками
        } finally {
          attempt.done();
        }
        let parts: any[][];
        if (whole === null) parts = await sliceParts();
        else {
          const rejection = whole.ok ? null : await whole.text();
          if (rejection === null) parts = [pointItems(await whole.json())];
          else if (isPeriodRejection(whole.status, rejection)) parts = await sliceParts();
          else throw new Error("API unavailable");
        }
        if (state.dataLoadId !== loadId) return;
        bucket.set(cacheKey, parts.flat());
      }
      if (state.dataLoadId !== loadId) return;
      renderAdvancedFilters();
    }
    // Пересобираем rawItems только когда набор реально изменился; место подписи —
    // география и смену набора переживает (см. applyRegion в geom.ts)
    const mergedKey = `${bucketKey}|${cacheKey}`;
    if (state.rawItemsKey !== mergedKey) {
      state.rawItemsKey = mergedKey;
      state.rawItems = bucket.get(cacheKey) ?? [];
    }
    applyDashboardGate();
    state.loadingId = 0; // готово — отрисовка красит числа и снимает пульс
    renderMapData(view);
  } catch (error) {
    // Чужой (более свежий) запрос свои классы не трогает — его пульс не гасим
    if (state.loadingId === loadId) {
      state.loadingId = 0; // счётчики остаются «—», пока ждётся новый лукап места — пульс ведёт countsWait
      $("#statistics").classList.toggle("counts-loading", countsWait());
      $("#chart").classList.toggle("counts-loading", countsWait());
    }
    if (error.name !== "AbortError") setStatus(t("unavailable"));
  }
}

async function loadFilters() {
  // Самая первая загрузка: счётчики «—» уже стоят в разметке, а пульс включаем сразу —
  // пока едут справочники, loadMapData ещё не стартовал и некому его включить
  $("#statistics").classList.add("counts-loading");
  $("#chart").classList.add("counts-loading");
  try {
    const fieldsResponse = await apiFetch(`${api}/dtp/filter_fields`);
    if (!fieldsResponse.ok) throw new Error("API unavailable");
    // Секции проф-фильтра: EM_TYPE фильтруется на клиенте (поле em_type_id есть в точках),
    // серверные секции (serverSections) уходят параметрами в /dtp/points
    const fields = await fieldsResponse.json(), advancedFields = fields.filter((field) => field.name === "EM_TYPE" || serverSections.includes(field.name));
    const dictionaries = await Promise.all(advancedFields.map(async (field) => {
      // Словари грузятся лениво: секции — при открытии про-панели (loadLazyDicts),
      // каскадные (PLACE/ROAD/STREET/NP/MODEL) — по выбору родителя (refreshCascade).
      // Исключение — EM_TYPE: его имена нужны сразу для попапов и категорий
      if (field.name !== "EM_TYPE") return [field, []];
      const response = await apiFetch(`${api}/dict/${field.dict}`);
      return [field, response.ok ? await response.json() : []];
    }));
    // В emTypeNames идут только виды ДТП: id других словарей пересекаются и сломают попапы
    for (const [field, values] of dictionaries) if (field.name === "EM_TYPE") for (const value of values) emTypeNames.set(Number(value.id), value.name);
    const end = new Date(dataRange.max), start = new Date(end); start.setDate(1); start.setMonth(start.getMonth() - 11);
    $("#start-date").value = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-01`; $("#end-date").value = dataRange.max; state.minDate = dataRange.min; state.maxDate = dataRange.max;
    state.filters = enrichFilters([
      { name:"participant_categories", values:[
        { preview:"Все участники", value:1, default:true },
        { preview:"Пешеходы", value:2 },
        { preview:"Велосипедисты", value:3 },
        { preview:"Мотоциклисты", value:4 },
        { preview:"Общ. транспорт", value:5 },
        { preview:"Дети", value:6 },
      ] },
      { name:"severity", values:[{ preview:"Без пострадавших", value:0, ui_tone:"none" }, { preview:"Лёгкий", value:1, ui_tone:"light" }, { preview:"Тяжёлый", value:3, ui_tone:"serious" }, { preview:"С погибшими", value:4, ui_tone:"fatal" }] },
      ...dictionaries.map(([field, values]) => ({ name:field.name, key:field.name === "EM_TYPE" ? "category" : field.name, param:`${field.name}_IDS`, dict:field.dict, label:t(serverSectionLabels[field.name]) || field.caption, values:values.map((value) => ({ value:value.id, preview:value.name })) })),
      { name:"masks", key:"masks", param:"masks", label:t("signs"), values:maskFeatures.map(({ value, preview }) => ({ value, preview })) },
      { name:"intervals", key:"intervals", param:"intervals", label:t("quantity"), values:intervalFields },
    ]);
    state.participants = (state.filters.find((filter) => filter.name === "participant_categories")?.values || []).map((participant) => ({ ...participant, selected: Boolean(participant.default) }));
    // Индекс регионов ждём до первой отрисовки: имя субъекта нужно статусу и заголовку графика
    const rows = await apiFetch(`${api}/dict/regions`).then((response) => response.ok ? response.json() : []).catch(() => []);
    for (const row of rows || []) if (row?.name && row.id !== 1) regionIndex.push({ id:Number(row.id), name:String(row.name), lower:String(row.name).toLowerCase() });
    actions.applyLanguage();
    updateTerritoryCard();
    applyDashboardGate(); // прямая ссылка с ?zoom=<малый> открывает карту без дэшборда
    // Прямая ссылка на территорию (?region=<id>) закрепляет её и сама грузит точки —
    // стартовая загрузка тут не нужна, selectRegion вызовет loadMapData
    const regionId = Number(mapQuery.get("region"));
    if (Number.isFinite(regionId) && regionId > 0) selectRegion(regionIndex.find((region) => region.id === regionId) || { id:regionId, name:String(regionId) });
    else loadMapData();
  } catch {
    // Справочники не доехали: пульс гасим (он больше никем не будет снят), счётчики остаются «—»
    $("#statistics").classList.remove("counts-loading");
    $("#chart").classList.remove("counts-loading");
    setStatus(t("unavailable"));
  }
}

export { loadMapData, loadFilters, applyHeatMode, refreshRender };
