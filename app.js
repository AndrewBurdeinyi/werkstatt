import clean from "./purify.js";
import { zipSync, strToU8 } from "./flate.js";
const $ = (id) => document.getElementById(id),
  on = (id, f) => ($(id).onclick = f);
const el = (tag, text, parent) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  parent?.append(n);
  return n;
};
function button(p, t, f) {
  const b = el("button", t, p);
  b.onclick = f;
  return b;
}
function error(e) {
  $("error").textContent = String(e);
  if ($("modal").open) el("p", String(e), $("content"));
}
window.onunhandledrejection = (e) => error(e.reason);
const worker = new Worker("db.js", { type: "module" }),
  pending = new Map();
let seq = 0,
  info,
  docs,
  map,
  shown = [],
  mode = "",
  active,
  revision = 0,
  filterSeq = 0,
  pin,
  car = {};
worker.onerror = (e) => error(e.message || "Не удалось загрузить SQLite");
worker.onmessage = ({ data: r }) => {
  if (r.progress) {
    $("progress").value = r.progress;
    $("status").textContent =
      r.progress === 1 ? "Проверка базы…" : Math.floor(100 * r.progress) + "%";
    return;
  }
  const [resolve, reject] = pending.get(r.seq);
  pending.delete(r.seq);
  r.error ? reject(Error(r.error)) : resolve(r.value);
};
function ask(op, args = {}) {
  return new Promise((resolve, reject) => {
    pending.set(++seq, [resolve, reject]);
    worker.postMessage({ seq, op, ...args });
  });
}
const store = localStorage,
  key = (k) => "werkstatt." + info.id + "." + k,
  get = (k) => JSON.parse(store.getItem(key(k)) || "[]"),
  save = (k, x) => store.setItem(key(k), JSON.stringify(x));
function remember(k, x) {
  if (x) save(k, [x, ...get(k).filter((i) => x !== i)].slice(0, 100));
}
function screen(id) {
  $("vehicleBar").hidden = id !== "main" || mode !== "parts";
  for (const k of ["start", "garage", "main"]) $(k).hidden = k !== id;
}
function popup(title) {
  const p = $("content");
  p.replaceChildren();
  el("h2", title, p);
  if (!$("modal").open) $("modal").showModal();
  return p;
}
navigator.serviceWorker
  .register("sw.js")
  .then((r) => {
    r.onupdatefound = () => {
      const w = r.installing;
      w.onstatechange = () => {
        if (w.state === "installed" && r.waiting)
          $("offline").textContent = "Обновление при закрытии";
      };
    };
    return navigator.serviceWorker.ready;
  })
  .then(() => ($("offline").textContent = "✓ Офлайн"))
  .catch(() => ($("offline").textContent = "Нет офлайн-кэша"));
on("manage", () => screen("start"));
on("cancel", () => worker.postMessage({ op: "cancel" }));
on("remove", async () => {
  if (confirm("Удалить локальную базу? История останется.")) {
    await ask("remove");
    delete store.wkActive;
    location.replace("./");
  }
});
$("file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  $("error").textContent = "";
  $("progress").value = 0;
  $("cancel").hidden = $("progress").hidden = false;
  e.target.disabled = true;
  $("remove").disabled = true;
  try {
    await navigator.storage.persist?.().catch(() => false);
    const { usage, quota } = await navigator.storage.estimate();
    if (quota - usage < file.size)
      throw Error("Недостаточно свободного места для новой копии");
    const name = store.wkActive === "/one" ? "/two" : "/one";
    store.wkPending = "1";
    await ask("import", { name, file });
    store.wkActive = name;
    location.reload();
  } catch (err) {
    error(/quota|space/i.test(err) ? "Недостаточно места" : err);
    $("status").textContent = "Выберите файл повторно";
  } finally {
    delete store.wkPending;
    e.target.disabled = false;
    e.target.value = "";
    $("cancel").hidden = $("progress").hidden = true;
    $("remove").disabled = false;
  }
};
const unique = (a) =>
  [...new Set(a.filter((x) => x != null && x !== ""))].sort();
function select(p, label, values, value, change) {
  const s = el("select", null, p);
  s.title = label;
  s.add(new Option(label, ""));
  for (const x of unique(values)) s.add(new Option(x, x));
  s.value = value || "";
  s.onchange = () => change(s.value);
  return s;
}
const model = (v) => v.market + " / " + v.code + " · " + v.name;
function garage() {
  screen("garage");
  const p = $("cars");
  p.replaceChildren();
  let vs = info.vehicles;
  for (const [k, t, f] of [
    ["model", "Рынок и модель", model],
    ["year", "Модельный год", (v) => v.year],
    ["drive", "Привод", (v) => v.drive],
    ["engines", "Двигатель", (v) => Object.keys(v.engines || {})],
    ["gearboxes", "КПП", (v) => Object.keys(v.gearboxes || {})],
  ]) {
    const label = el("label", t, p);
    select(label, "Все", vs.flatMap(f), car[k], (x) => {
      car[k] = x;
      let clear = false;
      for (const n of ["model", "year", "drive", "engines", "gearboxes"]) {
        if (clear) delete car[n];
        if (k === n) clear = true;
      }
      save("car", car);
      garage();
    });
    if (car[k]) vs = vs.filter((v) => [f(v)].flat().some((x) => x == car[k]));
  }
  button(p, "Модификации", () => {
    const box = popup("Модификации");
    for (const v of vs) {
      const details = el("details", null, box);
      el("summary", model(v) + " " + v.year, details);
      el("pre", JSON.stringify(v, null, 2), details);
    }
  });
}
const isPart = (d) => d.kind === "parts",
  title = (d) => d.ruTitle || d.title || d.id;
const repairGroups = {
  "035": "91",
  "057": "91",
  "063": "94 96",
  "065": "91",
  "066": "91",
  "075": "66",
  "097": "97",
  100: "00 10 13 15 17 19",
  103: "13 15",
  105: "13",
  107: "13",
  109: "15",
  115: "17",
  117: "17 19",
  121: "19",
  127: "20 23",
  129: "24 25",
  130: "20 23",
  131: "26",
  133: "24 25",
  141: "30",
  145: "21",
  199: "10",
  201: "20",
  253: "26",
  260: "87",
  261: "82",
  300: "00 34 37",
  301: "34 35",
  311: "34 35",
  315: "37 38",
  317: "37 38",
  321: "32 37 38",
  323: "35",
  325: "38",
  399: "34 37",
  409: "39",
  422: "48",
  500: "39",
  521: "39",
  525: "39",
  609: "46 47",
  611: "47",
  612: "47",
  614: "45",
  615: "46 47",
  711: "34",
  713: "37",
  721: "30 47",
  800: "50",
  803: "50",
  804: "50",
  805: "50",
  807: "63",
  809: "50 66",
  813: "55 66",
  817: "60",
  819: "80 87",
  820: "87 80",
  821: "66",
  823: "55",
  827: "55",
  831: "57",
  833: "58",
  837: "57 64",
  839: "58 64",
  845: "64",
  849: "66",
  853: "66",
  857: "68 70",
  860: "68",
  861: "68",
  862: "57 58 96",
  863: "70",
  867: "70",
  877: "60",
  880: "69",
  881: "72 74",
  885: "72 74",
  887: "68",
  903: "27",
  905: "28 24 25",
  906: "23 24 25",
  907: "96",
  911: "27",
  915: "27",
  919: "90",
  927: "37",
  937: "97",
  941: "94",
  943: "94",
  945: "94",
  947: "94",
  951: "96",
  953: "96",
  955: "92",
  957: "90",
  959: "96",
  963: "82",
  971: "97",
};
const chassisSections = {
  407: [338, 342, 416, 333],
  419: [453, 462, 465, 471, 427, 437, 441],
  422: [427, 432, 437, 441, 476, 480, 488, 494, 502, 507, 514],
  500: [358, 371],
  501: [367, 389, 392],
  505: [371, 358, 383, 363, 389, 367, 416, 333],
  511: [363, 383, 333, 397, 404],
  601: [411, 416],
  616: [397, 404],
  199: [338],
};
let vehicle,
  catalogState = {},
  returnPlate,
  chassisReady,
  repairFocus;
const groupNames = [
  "Аксессуары",
  "Двигатель и сцепление",
  "Топливо, выпуск и отопление",
  "Трансмиссия",
  "Передняя ось и рулевое управление",
  "Задняя ось",
  "Колёса и тормоза",
  "Рычаги и защитные экраны",
  "Кузов",
  "Электрооборудование",
];
const mobile = () => matchMedia("(max-width:800px),(max-height:500px)").matches;
function field(parent, id, label, items, value, fn) {
  const wrap = el("label", label, parent),
    s = el("select", null, wrap);
  s.id = id;
  for (const [key, text] of items) s.add(new Option(text, key));
  if (items.some(([k]) => k == value)) s.value = value;
  s.onchange = () => fn(s.value);
  return s.value;
}
function catalogControls(preferred) {
  const bar = $("vehicleBar"),
    opts = $("options"),
    state = catalogState;
  bar.replaceChildren();
  opts.replaceChildren();
  const vs = info.vehicles;
  let v =
    vs.find(
      (x) => model(x) === car.model && (!car.year || x.year == car.year),
    ) ||
    vs.find(
      (x) =>
        (!car.year || x.year == car.year) &&
        (!car.drive || x.drive === car.drive) &&
        (!car.engines || x.engines?.[car.engines]) &&
        (!car.gearboxes || x.gearboxes?.[car.gearboxes]) &&
        x.code === "A10Q" &&
        x.year == 1994 &&
        x.market === "RDW",
    ) ||
    vs.find(
      (x) =>
        (!car.year || x.year == car.year) &&
        (!car.drive || x.drive === car.drive),
    ) ||
    vs[0];
  if (preferred?.catalogs && !preferred.catalogs.includes(v.catalog))
    v = vs.find((x) => preferred.catalogs.includes(x.catalog)) || v;
  vehicle = v;
  function choose(next) {
    car = { model: model(next), year: String(next.year), drive: next.drive };
    save("car", car);
    state.group = state.sub = "";
    $("q").value = "";
    catalogControls();
    refreshCatalog();
  }
  const pairs = (a) => unique(a).map((x) => [x, x]);
  field(bar, "market", "Рынок", pairs(vs.map((x) => x.market)), v.market, (x) =>
    choose(
      vs.find((y) => y.market === x && y.code === v.code && y.year == v.year) ||
        vs.find((y) => y.market === x),
    ),
  );
  const market = vs.filter((x) => x.market === v.market),
    years = market.filter((x) => x.code === v.code);
  field(
    bar,
    "model",
    "Автомобиль",
    [...new Map(market.map((x) => [x.code, x.name])).entries()].sort((a, b) =>
      a[1].localeCompare(b[1]),
    ),
    v.code,
    (x) =>
      choose(
        market.find((y) => y.code === x && y.year == v.year) ||
          market.find((y) => y.code === x),
      ),
  );
  field(
    bar,
    "year",
    "Модельный год",
    pairs(years.map((x) => x.year)),
    v.year,
    (x) => choose(years.find((y) => y.year == x)),
  );
  button(bar, "Модификации", () => {
    const box = popup(v.name + " · " + v.year + " · " + v.market);
    for (const [label, values] of [
      ["Двигатели", v.engines],
      ["Коробки передач", v.gearboxes],
    ]) {
      el("h3", label, box);
      for (const [k, t] of Object.entries(values || {}))
        el("div", k + " · " + t, box);
    }
    for (const row of v.spec || [])
      el(
        "p",
        [row.code, row.text, row.from, row.to].filter(Boolean).join(" · "),
        box,
      );
    if (v.pr?.length) el("p", "PR · " + v.pr.join(", "), box);
  });
  const plates = docs.filter(
    (d) => isPart(d) && d.catalogs?.includes(v.catalog),
  );
  state.scope = field(
    opts,
    "scope",
    "Поиск",
    [
      ["all", "Все автомобили"],
      ["one", "Выбранный автомобиль"],
    ],
    state.scope || "all",
    (x) => {
      state.scope = x;
      refreshCatalog();
    },
  );
  state.group = field(
    opts,
    "group",
    "Группа",
    [
      ["", "Все группы"],
      ...unique(plates.map((x) => x.hg)).map((k) => [
        k,
        k + " · " + (groupNames[k] || k),
      ]),
    ],
    state.group,
    (x) => {
      state.group = x;
      state.sub = "";
      $("q").value = "";
      catalogControls();
      refreshCatalog();
    },
  );
  const subs = new Map();
  for (const d of plates)
    if ((!state.group || state.group === d.hg) && !subs.has(d.hgug))
      subs.set(d.hgug, d.title.replace(/^.*? · /, ""));
  state.sub = field(
    opts,
    "sub",
    "Подгруппа",
    [
      ["", "Все подгруппы"],
      ...[...subs].sort().map(([k, t]) => [k, k + " · " + t.slice(0, 52)]),
    ],
    state.sub,
    (x) => {
      state.sub = x;
      $("q").value = "";
      refreshCatalog();
    },
  );
  const extra = el("details", null, opts);
  el("summary", "Двигатель, КПП и PR", extra);
  for (const [k, t] of [
    ["engines", "Двигатель"],
    ["gearboxes", "КПП"],
    ["pr", "PR"],
  ]) {
    const values = unique(plates.flatMap((d) => d[k] || []));
    if (values.length)
      filters[k] = field(
        extra,
        "filter-" + k,
        t,
        [["", "Все"], ...pairs(values)],
        filters[k],
        (x) => {
          filters[k] = x;
          refreshCatalog();
        },
      );
  }
  save("catalog", state);
}
async function refreshCatalog() {
  save("catalog", catalogState);
  const ok = await filter();
  if (!ok || mode !== "parts") return;
  if (shown.length && !mobile()) await view(shown[0].id, "", true, false);
  else {
    ++revision;
    $("main").classList.remove("reading");
    $("reader").replaceChildren();
    $("tools").replaceChildren();
    $("repairs").hidden = true;
    if (!shown.length)
      el("p", "Нет схем. Измените фильтры или запрос.", $("reader"));
  }
}
function syncLayout(plate) {
  $("main").classList.toggle("catalog", plate);
  $("vehicleBar").hidden = mode !== "parts" || $("main").hidden;
  $("repairs").hidden = !plate;
}
function prepareChassis() {
  if (!chassisReady)
    chassisReady = (async () => {
      const files = await ask("chassis");
      const starts = [
        322, 325, 329, 333, 338, 342, 349, 358, 363, 367, 371, 383, 389, 392,
        397, 404, 411, 416, 427, 432, 437, 441, 453, 462, 465, 471, 476, 480,
        488, 494, 502, 507, 514,
      ];
      const headings = new Map();
      for (const { id, path } of files) {
        const n = Number(path?.match(/(\d{3})\.xml$/i)?.[1]);
        const head = starts.findLast((x) => x <= n);
        const d = map.get(id);
        if (!d || !head) continue;
        d.head = head;
        d.rank = n - head;
        if (n === head) headings.set(head, title(d));
      }
      for (const d of docs) if (d.head) d.chapter = headings.get(d.head);
    })();
  return chassisReady;
}
function matchRepairs(plate, v) {
  const k = plate.hgug,
    text = plate.title.replace(/^.*? · /, "").toLowerCase();
  const quattro = v?.code?.endsWith("Q") || v?.drive === "quattro";
  let sections = chassisSections[k] || [],
    groups = repairGroups[k] || "";
  if (plate.alias === "505-030") sections = [383, 389, 371, 333, 416, 404, 329];
  if (plate.alias === "505-020") sections = [371, 358, 416];
  if (k === "500" && /передач/.test(text)) sections = [];
  if (k === "500" && /балка/.test(text)) groups = "";
  if (k === "407" && /приводной вал/.test(text)) sections = [349];
  if (k === "616" && /диск/.test(text)) sections = [411, 416];
  if (k === "927" && /abs|абс/.test(text)) groups = "45";
  if (k === "927" && /акб|аккумулятор/.test(text)) groups = "27";
  if (k === "907" && /двигател|лямбда/.test(text)) groups = "23 24 25 28";
  if (k === "905" && /замок/.test(text)) groups = "96 28";
  const oems = new Set(plate.oem),
    codes = new Set(
      [
        ...(plate.model?.match(/\b[A-Z0-9]{2,4}\b/g) || []),
        car.engines,
        car.gearboxes,
      ].filter(Boolean),
    );
  const roots = (text.replaceAll("ё", "е").match(/[а-я]{5,}/g) || [])
    .filter(
      (w) =>
        !/^(детал|передн|задн|прав|левы|верхн|нижн|устан|крепл|части|компл|ориги|систе|модел|автом|кронш|уплот|кольц|ремон|специ|соеди|вариа|общи|допол|электр|управ|механ|регул|облиц|разли)/.test(
          w,
        ),
    )
    .map((w) => w.slice(0, 7));
  if (/амортиз|подвеск|пружин/.test(text)) roots.push("амортиз");
  if (/кулак|ступиц/.test(text)) roots.push("ступиц");
  if (/кондицион|испарител/.test(text)) roots.push("кондицион");
  const exact = [],
    topics = new Map(),
    other = new Map();
  const add = (bucket, label, rank, d) => {
    if (!bucket.has(label)) bucket.set(label, { label, rank, items: [] });
    bucket.get(label).items.push(d);
  };
  const wrong = quattro
    ? ["4A-S-S01E", "4A-S-S012", "4A-A-A01K"]
    : ["4A-A-A018", "4A-A-A01F", "4A-S-S01A", "4A-S-S01EA"];
  const allowed = new Set(groups.split(" ").filter(Boolean));
  for (const d of docs) {
    if (isPart(d)) continue;
    const numbers = d.oem?.filter((n) => oems.has(n));
    if (numbers?.length) {
      exact.push({ d, numbers });
      continue;
    }
    const name = title(d).toLowerCase().replaceAll("ё", "е");
    if (d.head) {
      const rank = sections.indexOf(d.head),
        label = d.chapter || title(d);
      if (
        rank >= 0 &&
        !(quattro ? /передним приводом/i : /полным приводом/i).test(
          label + (d.head === 416 ? " " + name : ""),
        )
      )
        add(topics, label, rank, d);
      continue;
    }
    if (wrong.includes(d.book)) continue;
    const family = d.book?.split("-")[1],
      direct = d.category === "Direct C4";
    const ids = [
      ...(d.engines || []),
      ...(d.gearboxes || []),
      ...(d.differentials || []),
    ];
    const shared = ids.some((c) => codes.has(c)),
      variant = codes.size && ids.length && !shared;
    const byName = roots.some((w) => name.includes(w));
    const groupMatch =
      allowed.has(d.group) &&
      (d.group !== "00" ||
        (k === "100" ? family === "MM" : ["A", "S"].includes(family)));
    const extra =
      (k === "601" && d.book === "A00.ARRA.00") ||
      (["260", "820", "819"].includes(k) &&
        (/^A00\.5330/.test(d.book) ||
          d.book === "USA5R0331" ||
          (d.group === "01" && family === "HK"))) ||
      (["407", "505", "511", "419", "422", "601", "501"].includes(k) &&
        /^USA5R032[89]$/.test(d.book)) ||
      (d.group === "01" &&
        ((family === "MG" &&
          shared &&
          ["133", "906", "130", "905"].includes(k)) ||
          (family === "A" && k === "927")));
    if (groupMatch || extra) {
      add(
        direct && !variant && !/^USA5R|^A00\./.test(d.book) ? topics : other,
        [d.system, d.group, d.book].filter(Boolean).join(" · "),
        10 + (shared ? 0 : byName ? 1 : 2),
        d,
      );
    } else if (
      byName &&
      (!d.group || !groups || d.kind !== "rl" || d.group === "01") &&
      !(k === "505" && /передн/.test(name))
    )
      add(
        other,
        (direct ? "По названию" : "Другие модели") + " · " + d.book,
        direct ? 20 : 30,
        d,
      );
  }
  const order = (b) =>
    [...b.values()]
      .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label, "ru"))
      .map((g) => ({
        ...g,
        items: g.items.sort(
          (a, b) =>
            (a.rank || 0) - (b.rank || 0) ||
            a.id.localeCompare(b.id, "en", { numeric: true }),
        ),
      }));
  return { exact, topics: order(topics), other: order(other), quattro };
}
function showRepairs(plate, token) {
  const panel = $("repairs");
  panel.replaceChildren();
  panel.hidden = false;
  const selected =
    vehicle && plate.catalogs?.includes(vehicle.catalog)
      ? vehicle
      : info.vehicles.find((v) => plate.catalogs?.includes(v.catalog));
  const data = matchRepairs(plate, selected);
  const top = el("div", null, panel);
  top.className = "repairTop";
  el("strong", "ElsaWin", top);
  const count = (a) => a.reduce((n, g) => n + g.items.length, 0);
  el(
    "span",
    [
      plate.alias,
      data.quattro ? "quattro" : "Передний привод",
      "OEM · " + data.exact.length,
      "По теме · " + count(data.topics),
      "Ещё · " + count(data.other),
    ].join(" / "),
    top,
  );
  const enlarge = button(top, "Увеличить", () => {
    panel.classList.remove("shut");
    toggle.textContent = "Свернуть";
    enlarge.textContent = panel.classList.toggle("large")
      ? "Уменьшить"
      : "Увеличить";
  });
  const toggle = button(top, "Свернуть", () => {
    toggle.textContent = panel.classList.toggle("shut")
      ? "Развернуть"
      : "Свернуть";
  });
  const bar = el("div", null, panel);
  bar.className = "repairTools";
  const find = el("input", null, bar);
  find.type = "search";
  find.id = "repairFind";
  find.placeholder = "Найти в подборке…";
  let books = false,
    wire = plate.wiring || [];
  const toc = button(bar, "Оглавление", () => {
    books = !books;
    toc.textContent = books ? "К подборке" : "Оглавление";
    find.value = "";
    render();
  });
  button(bar, "Вся Эльза ↗", () => enter("elsa"));
  el("small", "Сверьте год и исполнение", bar);
  const body = el("div", null, panel);
  body.id = "repairBody";
  function docLink(parent, d, numbers = []) {
    const b = button(parent, title(d), () => {
      returnPlate = {
        id: plate.id,
        scroll: $("list").scrollTop,
        lines: document.querySelector(".partLines")?.scrollTop,
        diagram: document.querySelector(".diagramViewport")?.scrollTop,
        query: find.value,
        position: body.scrollTop,
        opened: [...body.querySelectorAll("details")].map((x) => x.open),
        books,
      };
      view(d.id);
    });
    b.dataset.doc = d.id;
    el(
      "small",
      [
        ...numbers,
        d.platform,
        d.defaultLang,
        ...(d.engines || []).slice(0, 6),
        ...(d.gearboxes || []).slice(0, 4),
      ]
        .filter(Boolean)
        .join(" · ") + " ↗",
      b,
    );
  }
  function render() {
    body.replaceChildren();
    const q = norm(find.value).replaceAll("Ё", "Е");
    const matches = (d) =>
      !q ||
      [
        title(d),
        d.title,
        d.chapter,
        d.id,
        d.book,
        ...(d.oem || []),
        ...(d.engines || []),
        ...(d.gearboxes || []),
      ].some((x) => x && norm(x).replaceAll("Ё", "Е").includes(q));
    function group(parent, label, items, open) {
      if (!items.length) return;
      const box = el("details", null, parent);
      el("summary", label + " · " + items.length, box);
      const fill = () => {
        if (box.open && box.childElementCount === 1)
          for (const d of items) docLink(box, d);
      };
      box.ontoggle = fill;
      box.open = open;
      fill();
    }
    if (books) {
      const byBook = new Map();
      for (const d of docs)
        if (!isPart(d) && matches(d)) {
          const name = [d.system, d.book].filter(Boolean).join(" · ");
          if (!byBook.has(name)) byBook.set(name, []);
          byBook.get(name).push(d);
        }
      for (const [name, items] of [...byBook].sort())
        group(body, name, items, false);
    } else {
      const wires = wire.filter((x) => map.has(x.id) && matches(map.get(x.id)));
      if (wires.length) {
        el("b", "Электросхемы по жгуту", body);
        for (const w of wires)
          docLink(
            body,
            map.get(w.id),
            w.pages?.length ? ["Листы " + w.pages.join(", ")] : [],
          );
      }
      const exact = data.exact.filter((x) => matches(x.d));
      if (exact.length) {
        el("b", "Упоминания OEM · проверьте применимость", body);
        for (const x of exact) docLink(body, x.d, x.numbers);
      }
      for (const g of data.topics)
        group(
          body,
          g.label,
          g.items.filter(matches),
          !!q || !body.childElementCount,
        );
      const more = data.other
        .map((g) => ({ ...g, items: g.items.filter(matches) }))
        .filter((g) => g.items.length);
      if (more.length) {
        const expanded = !!q || !body.childElementCount;
        const box = el("details", null, body);
        el(
          "summary",
          "По названию и для других исполнений · " + count(more),
          box,
        );
        box.open = expanded;
        for (const [i, g] of more.entries())
          group(box, g.label, g.items, !!q || !i);
      }
    }
    if (!body.childElementCount)
      el(
        "p",
        q ? "В подборке совпадений нет." : "Связанных руководств не найдено.",
        body,
      );
  }
  repairFocus = (a) => {
    if (token === revision) {
      wire = a || plate.wiring || [];
      render();
    }
  };
  find.oninput = render;
  const back = returnPlate?.id === plate.id ? returnPlate : null;
  if (back) {
    books = back.books;
    toc.textContent = books ? "К подборке" : "Оглавление";
    find.value = back.query;
  }
  render();
  if (back) {
    $("list").scrollTop = back.scroll;
    body
      .querySelectorAll("details")
      .forEach((x, i) => (x.open = !!back.opened[i]));
    requestAnimationFrame(() => (body.scrollTop = back.position));
  }
  returnPlate = null;
}

let filters = {};
async function enter(m, q = "", id) {
  if (!info) return;
  screen("main");
  $("main").classList.remove("reading");
  clearTimeout(timer);
  ++revision;
  mode = m;
  syncLayout(false);
  $("q").placeholder =
    m === "parts" ? "OEM, название, код или схема…" : "Название, код или OEM";
  filters = {};
  $("q").value = q;
  $("switch").textContent = m === "parts" ? "ELSA" : "ETKA";
  const p = $("options");
  p.replaceChildren();
  if (m === "parts") {
    catalogState = { ...get("catalog") };
    const target = map.get(id);
    if (
      target &&
      ((catalogState.group && catalogState.group !== target.hg) ||
        (catalogState.sub && catalogState.sub !== target.hgug))
    ) {
      catalogState.group = target.hg;
      catalogState.sub = target.hgug;
    }
    catalogControls(target);
    if (id) {
      await filter();
      await view(id);
    } else await refreshCatalog();
    return;
  }
  if (m) button(p, "Все каталоги", () => enter("", $("q").value));
  const base = docs.filter((d) => !m || isPart(d) === (m === "parts"));
  for (const [k, t] of Object.entries({
    system: "Система",
    kind: "Тип",
    pr: "PR",
    category: "Категория",
    platform: "Платформа",
    group: "Группа",
    hgug: "Подгруппа",
    book: "Книга",
    languages: "Язык",
    engines: "Двигатель",
    gearboxes: "КПП",
    differentials: "Редуктор",
  })) {
    const values = base.flatMap((d) => d[k] || []);
    if (values.length)
      select(p, t, values, "", (x) => {
        filters[k] = x;
        filter();
      });
  }
  await filter();
  if (id) await view(id);
  else if (shown.length && innerWidth > 800 && innerHeight > 500)
    await view(shown[0].id, "", true, false);
  else if (!shown.length) {
    $("reader").replaceChildren();
    $("tools").replaceChildren();
  }
}
const norm = (s) =>
  String(s)
    .toUpperCase()
    .replace(/[\s–-]/g, "");
async function filter() {
  const token = ++filterSeq,
    q = $("q").value.trim(),
    n = norm(q),
    hits = new Set(q ? await ask("search", { q }) : []);
  if (token !== filterSeq) return;
  const vs = info.vehicles.filter(
    (v) =>
      (!car.model || model(v) === car.model) &&
      (!car.year || v.year == car.year) &&
      (!car.drive || v.drive === car.drive),
  );
  const exact = (d) => d.oem?.some((o) => n && norm(o) === n);
  shown = docs.filter((d) => {
    if (mode && isPart(d) !== (mode === "parts")) return false;
    if (
      mode === "parts" &&
      ((!(q && catalogState.scope === "all") &&
        d.catalogs &&
        !d.catalogs.includes(vehicle.catalog)) ||
        (!q &&
          ((catalogState.group && catalogState.group !== d.hg) ||
            (catalogState.sub && catalogState.sub !== d.hgug))))
    )
      return false;
    if (
      mode &&
      !isPart(d) &&
      ["engines", "gearboxes"].some((k) =>
        car[k]
          ? !d[k]?.includes(car[k])
          : (car.model || car.year || car.drive) &&
            d.platform === "4A" &&
            d[k]?.length &&
            !vs.some((v) => d[k].some((c) => v[k]?.[c])),
      )
    )
      return false;
    if (
      Object.entries(filters).some(([k, x]) => x && ![d[k]].flat().includes(x))
    )
      return false;
    return (
      !q ||
      hits.has(d.id) ||
      exact(d) ||
      [
        d.id,
        d.title,
        d.ruTitle,
        d.alias,
        ...(d.mentions || []),
        ...(d.engines || []),
        ...(d.gearboxes || []),
        ...(d.differentials || []),
      ].some((x) => x && norm(x).includes(n))
    );
  });
  if (q) {
    const rank = (d) =>
      norm(d.alias || "") === n
        ? 3
        : exact(d)
          ? 2
          : mode === "parts" && d.catalogs?.includes(vehicle.catalog)
            ? 1
            : 0;
    shown.sort((a, b) => rank(b) - rank(a));
  }
  $("count").textContent = "Найдено · " + shown.length;
  const list = $("list");
  list.replaceChildren();
  list.scrollTop = 0;
  let i = 0;
  function more() {
    list.lastElementChild?.classList.contains("more") &&
      list.lastElementChild.remove();
    const end = Math.min(shown.length, i + 100);
    for (; i < end; i++) {
      const d = shown[i],
        b = button(list, title(d), () => {
          remember("queries", q);
          view(d.id);
        });
      b.dataset.id = d.id;
      el(
        "small",
        [isPart(d) ? "ETKA" : "ELSA", d.platform, d.group, d.book, d.remark]
          .filter(Boolean)
          .join(" · "),
        b,
      );
    }
    if (i < shown.length) button(list, "Ещё 100", more).className = "more";
  }
  more();
  return true;
}
let timer;
$("q").oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(
    () => (mode === "parts" ? refreshCatalog() : filter()),
    180,
  );
};
$("q").onchange = () => remember("queries", $("q").value);
on("reset", () => {
  if (mode === "parts") {
    save("catalog", {});
    return enter("parts");
  }
  car = {};
  save("car", car);
  enter(mode);
});
on("home", garage);
on("brand", () => info && garage());
on("resume", () => info && garage());
on("parts", () => enter("parts"));
on("elsa", () => enter("elsa"));
on("switch", () => enter(mode === "parts" ? "elsa" : "parts", $("q").value));
function link(p, id) {
  const d = map.get(id);
  if (d)
    button(p, title(d), () => {
      $("modal").close();
      enter(isPart(d) ? "parts" : "elsa", "", id);
    });
}
for (const [id, k, t] of [
  ["saved", "stars", "Избранное"],
  ["recent", "history", "История"],
])
  on(id, () => {
    if (!info) return;
    const p = popup(t);
    if (k === "history") {
      for (const q of get("queries"))
        button(p, q, () => {
          $("modal").close();
          enter("", q);
        });
      el("hr", null, p);
    }
    for (const i of get(k)) link(p, i);
  });
function download(blob, name) {
  const a = el("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const dataUrl = (b) =>
  new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsDataURL(b);
  });
async function asset(id) {
  const r = await ask("asset", { id });
  if (!r) return;
  if (r.ext === "svg") {
    const xml = new DOMParser().parseFromString(
      new TextDecoder().decode(r.body),
      "image/svg+xml",
    );
    for (const node of xml.querySelectorAll("image")) {
      const src = node.getAttribute("href") || node.getAttribute("xlink:href");
      if (!src || !/^[-\w./]+\.(png|jpe?g)$/i.test(src)) continue;
      const sub = await ask("asset", {
        id: new URL(src, "https://local/" + id).pathname.slice(1),
      });
      if (sub && /^(png|jpe?g)$/i.test(sub.ext)) {
        node.removeAttribute("xlink:href");
        node.setAttribute(
          "href",
          await dataUrl(new Blob([sub.body], { type: "image/" + sub.ext })),
        );
      }
    }
    const safe = clean.sanitize(new XMLSerializer().serializeToString(xml), {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ["script", "foreignObject", "animate", "set", "a"],
    });
    r.body = strToU8(safe);
  }
  if (!/^(svg|png|jpe?g|gif|webp)$/i.test(r.ext)) return;
  r.blob = new Blob([r.body], {
    type: "image/" + (r.ext === "svg" ? "svg+xml" : r.ext),
  });
  return r;
}
function body(html) {
  const inert = document.createElement("template");
  inert.innerHTML = html;
  for (const img of inert.content.querySelectorAll("img[src]")) {
    img.dataset.ref = img.getAttribute("src");
    img.removeAttribute("src");
  }
  const frag = clean.sanitize(inert.content, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS:
      "h1 h2 h3 h4 h5 i b u strong em pre div p tr table thead th td tbody ol ul li sup sub br hr small span figure figcaption img button a aside".split(
        " ",
      ),
    ALLOWED_ATTR: [
      "id",
      "colspan",
      "rowspan",
      "href",
      "alt",
      "title",
      "data-anchor",
      "data-doc",
      "data-ref",
    ],
  });
  for (const a of frag.querySelectorAll("[href]")) {
    const x = a.getAttribute("href");
    a.removeAttribute("href");
    if (x.startsWith("#el-")) a.onclick = () => $(x.slice(1))?.scrollIntoView();
  }
  for (const n of frag.querySelectorAll("[id]"))
    if (!n.id.startsWith("el-")) n.removeAttribute("id");
  return frag;
}
let urls = [];
async function image(img, id, token) {
  const r = await asset(decodeURIComponent(id));
  if (token !== revision) return;
  if (!r) {
    const note = el("p", "В исходной библиотеке нет изображения · " + id);
    note.className = "notice";
    img.replaceWith(note);
    return;
  }
  img.src = URL.createObjectURL(r.blob);
  urls.push(img.src);
  img.onclick = () => zoom(img.src);
}
function details(p, d, r, token) {
  const rows = r.meta.rows || d.rows || [],
    info = r.meta.imageInfo || d.imageInfo;
  if (d.pics.length) {
    const frame = el("div", null, p);
    frame.className = "drawing";
    image(el("img", null, frame), d.pics[0], token);
    for (const h of info.hotspots || []) {
      const b = button(frame, "", () => focus(h.label, true));
      b.className = "hot";
      b.dataset.pos = h.label;
      b.title = h.label;
      Object.assign(b.style, {
        left: (100 * h.x) / info.width + "%",
        top: (100 * h.y) / info.height + "%",
        width: (100 * h.w) / info.width + "%",
        height: (100 * h.h) / info.height + "%",
      });
    }
  }
  if (!d.pics.length) el("small", "Таблица без иллюстрации", p);
  function focus(n, from) {
    const rowWire = rows.find(
      (x) =>
        norm(x.position).replace(/[()]/g, "") === norm(n).replace(/[()]/g, ""),
    )?.wiring;
    repairFocus?.(rowWire?.length ? rowWire : d.wiring);
    for (const x of p.querySelectorAll("[data-pos]"))
      x.classList.toggle(
        "on",
        norm(x.dataset.pos).replace(/[()]/g, "") ===
          norm(n).replace(/[()]/g, ""),
      );
    p.querySelector(from ? "tr.on" : ".hot.on")?.scrollIntoView({
      block: "center",
    });
  }
  for (const [k, v] of Object.entries(r.meta.notes || {}))
    if (v?.text) el("p", k + " · " + v.text, p);
  const table = el("table", null, p),
    head = el("tr", null, table);
  for (const t of ["Поз.", "OEM", "Деталь и условия", "Кол."])
    el("th", t, head);
  for (const x of rows) {
    const tr = el("tr", null, table);
    tr.dataset.pos = x.position || "";
    tr.onclick = () => focus(x.position, false);
    el("td", x.position, tr);
    const td = el("td", null, tr);
    if (x.oem) {
      button(td, x.oem, () => part(x.oem));
      button(td, "⧉", () => navigator.clipboard.writeText(x.oem));
      if (norm(x.oem) === norm($("q").value)) tr.className = "on";
    }
    el(
      "td",
      [x.name, x.note, x.condition, ...(x.raw?.DH || []), x.raw?.BA, x.raw?.BB]
        .filter(Boolean)
        .join(" · "),
      tr,
    );
    el("td", x.quantity, tr);
  }
  button(
    p,
    pin ? "Сравнить с закреплённой" : "Закрепить для сравнения",
    (e) => {
      if (!pin) {
        pin = { rows, d };
        e.target.textContent = "Закреплено";
        return;
      }
      const box = popup(pin.d.title + " ↔ " + d.title);
      for (const n of unique([...pin.rows, ...rows].map((x) => x.oem))) {
        const a = pin.rows.filter((x) => x.oem === n),
          b = rows.filter((x) => x.oem === n);
        const summary = el("details", null, box);
        el(
          "summary",
          n +
            " · " +
            (!a.length
              ? "Справа"
              : !b.length
                ? "Слева"
                : JSON.stringify(a) === JSON.stringify(b)
                  ? "Совпадают"
                  : "Различия"),
          summary,
        );
        el("pre", JSON.stringify([a, b], null, 2), summary);
      }
      pin = null;
    },
  );
}
async function part(id) {
  const p = popup(id),
    seen = new Set(),
    queue = [id];
  while (queue.length) {
    const n = queue.pop();
    if (seen.has(n)) continue;
    seen.add(n);
    const x = await ask("part", { id: n });
    el("h3", n + " " + (x.name || ""), p);
    for (const a of Object.values(x.notes || {})) el("p", a.text, p);
    for (const r of x.replacements || []) {
      el("p", "→ " + [r.target, r.quantity, r.note].join(" "), p);
      queue.push(r.target);
    }
  }
  for (const d of docs) if (d.oem?.includes(id)) link(p, d.id);
}
function warnings(d, r, auto) {
  if (isPart(d)) return [];
  return [
    auto &&
      r.translation &&
      "Машинный перевод с " + r.sel.lang + ". Сверьте оригинал.",
    d.category &&
      d.category !== "Direct C4" &&
      (r.meta.confidence || "Проверьте применимость к автомобилю."),
    d.ru === "partial" && "Русская версия может быть неполной.",
    d.review &&
      "Числовые данные версий различаются. Сверьте значения и единицы.",
    r.meta.graphicOnly && "В этой версии доступна только графика.",
    r.meta.summaryOnly && "Доступна только карточка кампании.",
    ((auto && r.translation) || r.html).includes('class="unresolved"') &&
      "У части ссылок нет однозначной цели.",
  ].filter(Boolean);
}
async function view(id, h = "", auto = true, record = true, anchor = "") {
  const d = map.get(id);
  if (!d) throw Error("Нет документа " + id);
  const token = ++revision,
    r = await ask("doc", { id, h, q: filters.languages || d.defaultLang });
  if (isPart(d)) await prepareChassis();
  if (token !== revision) return;
  if (
    mode === "parts" &&
    isPart(d) &&
    vehicle &&
    !d.catalogs?.includes(vehicle.catalog) &&
    d.catalogs?.length
  ) {
    catalogControls(d);
  }
  syncLayout(isPart(d));
  repairFocus = null;
  const p = $("reader"),
    t = $("tools");
  urls.forEach((x) => URL.revokeObjectURL(x));
  urls = [];
  p.onscroll = null;
  p.replaceChildren();
  t.replaceChildren();
  active = id;
  if (filters.languages && !h) auto = false;
  if (!record && isPart(d)) {
    save("last", [id, r.sel.h, auto]);
    history.replaceState(null, "", "#/document?id=" + encodeURIComponent(id));
  }
  if (record) {
    remember("history", id);
    save("last", [id, r.sel.h, auto]);
    if (location.hash !== "#/document?id=" + encodeURIComponent(id))
      history.pushState(
        { werkstatt: true },
        "",
        "#/document?id=" + encodeURIComponent(id),
      );
  }
  $("main").classList.add("reading");
  for (const x of $("list").children)
    x.classList.toggle("on", x.dataset.id === id);
  button(t, "Список", () => $("main").classList.remove("reading")).id =
    "backlist";
  if (!isPart(d) && returnPlate)
    button(t, "← К схеме", () => view(returnPlate.id));
  if (isPart(d))
    button(t, "ElsaWin ↓", () => {
      if (!$("repairs").classList.contains("large"))
        $("repairs").querySelector(".repairTop button").click();
      else if ($("repairs").classList.contains("shut"))
        $("repairs").querySelector(".repairTop button:last-child").click();
      $("repairFind").focus();
    });
  button(t, "Назад", () => {
    if (history.state?.werkstatt) history.back();
    else if (get("history")[1]) view(get("history")[1]);
  });
  for (const [dx, label] of [
    [-1, "‹"],
    [1, "›"],
  ])
    button(t, label, () => {
      if (shown.length)
        view(shown[(shown.indexOf(d) + dx + shown.length) % shown.length].id);
    });
  button(t, get("stars").includes(id) ? "★" : "☆", (e) => {
    const a = get("stars");
    save("stars", a.includes(id) ? a.filter((i) => i !== id) : [id, ...a]);
    e.target.textContent = get("stars").includes(id) ? "★" : "☆";
  });
  if (!isPart(d)) {
    const s = el("select", null, t);
    for (const o of r.opts)
      s.add(new Option(o.lang + " · " + o.h.slice(0, 6), o.h));
    s.value = r.sel.h;
    s.onchange = () => view(id, s.value, false);
    if (r.translation)
      button(t, auto ? "Оригинал" : "Перевод", () => view(id, r.sel.h, !auto));
    button(t, "Исходник", async () =>
      download(
        new Blob([await ask("raw", { h: r.sel.h })]),
        "original." + (/\.html?$/i.test(r.meta.path) ? "html" : "xml"),
      ),
    );
  }
  button(t, "Экспорт", () => preview({ documents: [id] }, r.sel.h, auto));
  el(
    "small",
    [isPart(d) ? "ETKA" : "ELSA", d.book, d.group, id]
      .filter(Boolean)
      .join(" · "),
    p,
  );
  el("h2", auto ? title(d) : d.title, p);
  for (const note of warnings(d, r, auto))
    el("p", note, p).className = "notice";
  if (isPart(d)) details(p, d, r, token);
  else {
    const frag = body((auto && r.translation) || r.html);
    for (const b of frag.querySelectorAll("button[data-doc]"))
      b.onclick = () => view(b.dataset.doc, "", true, true, b.dataset.anchor);
    for (const img of frag.querySelectorAll("img")) {
      const ref = img.dataset.ref;
      if (ref?.startsWith("/asset/")) image(img, ref.slice(7), token);
    }
    p.append(frag);
  }
  if (d.refs?.length) {
    el("h3", "См. также", p);
    for (const k of d.refs) link(p, k);
  }
  if (!isPart(d) && d.oem?.length) {
    el("h3", "Связи по OEM · проверьте применимость", p);
    for (const n of d.oem) button(p, n, () => part(n));
  }
  if (isPart(d)) {
    const split = el("div", null, p);
    split.className = "plateSplit";
    const drawing = p.querySelector(".drawing");
    if (drawing) {
      const viewport = el("div", null, split);
      viewport.className = "diagramViewport";
      viewport.append(drawing);
      if (returnPlate?.id === id)
        drawing
          .querySelector("img")
          .addEventListener("load", () => (viewport.scrollTop = offset), {
            once: true,
          });
      const offset = returnPlate?.diagram || 0;
    } else split.classList.add("noDiagram");
    const lines = el("div", null, split);
    lines.className = "partLines";
    for (const child of [...p.children])
      if (child !== split && !child.matches("h2,small:first-child"))
        lines.append(child);
    if (returnPlate?.id === id) lines.scrollTop = returnPlate.lines || 0;
    showRepairs(d, token);
  }
  const pos = "pos." + id;
  const saved = Number(get(pos)) || 0;
  let moved = false;
  p.onpointerdown = p.onwheel = p.ontouchstart = () => (moved = true);
  for (const img of p.querySelectorAll("img"))
    img.addEventListener(
      "load",
      () => {
        if (!moved) restore();
      },
      { once: true },
    );
  const restore = () => {
    if (token === revision) {
      if (anchor) $("el-" + anchor)?.scrollIntoView();
      else p.scrollTop = saved;
      p.onscroll = () => save(pos, p.scrollTop);
    }
  };
  requestAnimationFrame(restore);
}
function zoom(src) {
  const dlg = $("zoom"),
    img = $("big"),
    pts = new Map();
  let x = 0,
    y = 0,
    s = 1;
  img.src = src;
  dlg.showModal();
  const draw = () =>
    (img.style.transform =
      "translate(" + x + "px," + y + "px) scale(" + s + ")");
  draw();
  const distance = () => {
    const [a, b] = pts.values();
    return b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
  };
  dlg.onpointerdown = (e) => {
    if (e.target === $("close")) return;
    dlg.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, e);
  };
  dlg.onpointermove = (e) => {
    const old = pts.get(e.pointerId);
    if (!old) return;
    const before = distance();
    pts.set(e.pointerId, e);
    if (before) s = Math.max(1, Math.min(12, (s * distance()) / before));
    else {
      x += e.clientX - old.clientX;
      y += e.clientY - old.clientY;
    }
    draw();
  };
  dlg.onpointerup = dlg.onpointercancel = (e) => pts.delete(e.pointerId);
  dlg.onwheel = (e) => {
    e.preventDefault();
    s = Math.max(1, Math.min(12, s * Math.exp(-e.deltaY / 500)));
    draw();
  };
  dlg.ondblclick = () => {
    s = s === 1 ? 2 : 1;
    x = y = 0;
    draw();
  };
}
on("close", () => $("zoom").close());
async function png(blob) {
  const img = new Image();
  img.src = URL.createObjectURL(blob);
  try {
    await img.decode();
    const c = el("canvas");
    const scale = Math.min(2, 4096 / Math.max(img.width, img.height));
    c.width = img.width * scale;
    c.height = img.height * scale;
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return new Uint8Array(
      await (await new Promise((resolve) => c.toBlob(resolve))).arrayBuffer(),
    );
  } finally {
    URL.revokeObjectURL(img.src);
  }
}
async function preview(req, h = "", auto = true) {
  const ids = req.documents;
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 50 ||
    ids.some((x) => typeof x !== "string" || x.length > 180)
  )
    throw Error("Укажите от 1 до 50 ID");
  const p = popup("Подготовка экспорта"),
    items = [];
  const has = (k) => !req.include || req.include.includes(k);
  el(
    "p",
    info.id +
      " · " +
      info.version +
      (req.version ? " · версия совпадает" : " · версия запроса не указана"),
    p,
  );
  for (const id of new Set(ids)) {
    const d = map.get(id);
    if (!d) {
      el("p", "Не найдено · " + id, p);
      continue;
    }
    const r = await ask("doc", { id, h, q: d.defaultLang });
    const frag = body((auto && r.translation) || r.html);
    for (const b of frag.querySelectorAll("p,tr,li,h2,h3,br")) b.append("\n");
    const text = isPart(d)
      ? (r.meta.rows || d.rows || [])
          .map((x) =>
            [x.position, x.oem, x.name, x.condition, x.note, x.quantity].join(
              " · ",
            ),
          )
          .join("\n")
      : frag.textContent;
    const data = {
      id,
      library: info.id,
      version: info.version,
      lang: r.sel.lang,
      hash: r.sel.h,
      translated: !!(auto && r.translation),
    };
    if (has("metadata"))
      Object.assign(data, {
        warnings: warnings(d, r, auto),
        title: auto ? title(d) : d.title,
        kind: d.kind,
        oem: d.oem,
        rows: r.meta.rows,
      });
    if (has("references")) data.refs = d.refs;
    if (has("text")) data.text = text;
    const files = { "document.json": strToU8(JSON.stringify(data, null, 2)) };
    if (has("text"))
      files["document.md"] = strToU8(
        "# " +
          (has("metadata") ? (auto ? title(d) : d.title) : id) +
          (warnings(d, r, auto).length
            ? "\n\n> " + warnings(d, r, auto).join(" ")
            : "") +
          "\n\n" +
          info.id +
          " / " +
          info.version +
          " / " +
          id +
          "\n\n" +
          text,
      );
    let size = 0;
    const refs = isPart(d)
      ? d.pics
      : [...frag.querySelectorAll("img")]
          .map((x) => x.dataset.ref?.slice(7))
          .filter(Boolean);
    if (has("illustrations"))
      for (const ref of new Set(refs)) {
        const x = await ask("asset", { id: decodeURIComponent(ref) });
        if (!x) {
          el("p", "Нет иллюстрации · " + ref, p);
          continue;
        }
        size += x.body.length;
      }
    size += Object.values(files).reduce((n, b) => n + b.length, 0);
    const label = el("label", null, p),
      check = el("input", null, label);
    check.type = "checkbox";
    check.checked = true;
    label.append(
      " " + id + " · " + title(d) + " · " + size.toLocaleString() + " Б",
    );
    el("hr", null, p);
    items.push({ check, size, files, refs, id });
  }
  const sum = el("p", null, p),
    out = el("div", null, p);
  const selected = () => items.filter((i) => i.check.checked);
  p.onchange = () => {
    out.replaceChildren();
    sum.textContent =
      "До конвертации · " +
      selected()
        .reduce((n, i) => n + i.size, 0)
        .toLocaleString() +
      " Б";
  };
  p.onchange();
  if (!items.length) return;
  button(p, "Подготовить выбранное", async () => {
    out.replaceChildren();
    const all = {},
      md = [];
    let j = 0;
    for (const item of selected()) {
      const prefix = ++j + "/";
      for (const [k, b] of Object.entries(item.files)) all[prefix + k] = b;
      if (item.files["document.md"])
        md.push(new TextDecoder().decode(item.files["document.md"]));
      let i = 0;
      if (has("illustrations"))
        for (const ref of new Set(item.refs)) {
          const x = await asset(decodeURIComponent(ref));
          if (!x) continue;
          const name = prefix + "img-" + ++i;
          all[name + "." + x.ext] = x.body;
          if (x.ext === "svg")
            try {
              all[name + ".png"] = await png(x.blob);
            } catch {
              el("p", "Не удалось преобразовать " + ref, out);
            }
        }
    }
    if (!j) return;
    const file = new File([zipSync(all, { level: 1 })], "Werkstatt.zip", {
      type: "application/zip",
    });
    button(out, "Скачать ZIP · " + file.size + " Б", () =>
      download(file, file.name),
    );
    if (navigator.canShare?.({ files: [file] }))
      button(out, "Поделиться", () => navigator.share({ files: [file] }));
    if (md.length)
      button(out, "Копировать текст", () =>
        navigator.clipboard.writeText(md.join("\n\n")),
      );
    for (const [k, b] of Object.entries(all))
      button(out, k, () => download(new Blob([b]), k.replace("/", "-")));
  });
  p.append(out);
}
async function request(raw) {
  if (!info) throw Error("Сначала подключите библиотеку");
  let r;
  if (raw.trim().startsWith("{")) r = JSON.parse(raw);
  else {
    const [route, params] = raw.slice(raw.indexOf("#") + 1).split("?"),
      s = new URLSearchParams(params);
    r = {
      action: route.slice(1),
      library: s.get("library"),
      version: s.get("version"),
      id: s.get("id"),
      q: s.get("q"),
      documents: s.get("ids")?.split(","),
    };
  }
  if (
    (r.library && r.library !== info.id) ||
    (r.version && String(r.version) !== info.version)
  )
    throw Error("Другая библиотека или версия");
  if (r.action === "export") return preview(r);
  $("modal").close();
  if (r.action === "document" && map.has(r.id)) {
    const [last, h, auto] = get("last");
    const m = isPart(map.get(r.id)) ? "parts" : "elsa";
    if (last === r.id) {
      await enter(m, "", r.id);
      return view(r.id, h, auto);
    }
    return enter(m, "", r.id);
  }
  if (r.action === "search" && typeof r.q === "string")
    return enter("", r.q.slice(0, 100));
  throw Error("Документ или команда не найдены");
}
on("exchange", () => {
  const p = popup("Запрос ChatGPT"),
    a = el("textarea", null, p);
  a.rows = 5;
  a.placeholder = "Вставьте ссылку или JSON";
  button(
    p,
    "Из буфера",
    async () => (a.value = await navigator.clipboard.readText()),
  );
  button(p, "Открыть запрос", () => request(a.value));
  const f = el("input", null, p);
  f.type = "file";
  f.accept = ".json";
  f.onchange = async () => {
    if (f.files[0]?.size < 100000) a.value = await f.files[0].text();
  };
  if (active)
    button(p, "Скопировать ссылку", () =>
      navigator.clipboard.writeText(
        location.href.split("#")[0] +
          "#/document?" +
          new URLSearchParams({
            id: active,
            library: info.id,
            version: info.version,
          }),
      ),
    );
});
async function start() {
  if (store.wkPending)
    $("status").textContent =
      "Предыдущий импорт прерван. Повторно выберите файл.";
  info = await ask("init", { name: store.wkActive });
  if (!info) return screen("start");
  $("resume").hidden = $("remove").hidden = false;
  $("library").textContent = $("identity").textContent =
    info.id + " / " + info.version;
  docs = await ask("list");
  const systems = {
    Двигатель: [10, 13, 15, 17, 19, 21, 26, 28],
    Топливо: [20, 23, 24, 25],
    "Коробка и привод": [30, 32, 34, 35, 37, 38, 39],
    Тормоза: [45, 46, 47],
    Ходовая: [40, 42, 48],
    Кузов: [50, 53, 55, 57, 58, 60, 61, 63, 64, 66],
    Салон: [68, 69, 70, 72, 74],
    Климат: [80, 82, 87],
    Электрика: [27, 90, 91, 92, 94, 96, 97],
  };
  for (const d of docs)
    if (!isPart(d))
      d.system =
        d.book === "slp" || d.kind === "slp"
          ? "Электросхемы"
          : Object.keys(systems).find((k) =>
              systems[k].includes(Number(d.group)),
            ) || "Прочее";
  map = new Map(docs.map((d) => [d.id, d]));
  car = { ...get("car") };
  window.onhashchange = () => {
    if (
      returnPlate &&
      location.hash === "#/document?id=" + encodeURIComponent(returnPlate.id)
    )
      return view(returnPlate.id);
    return location.hash ? request(location.hash) : garage();
  };
  garage();
  if (location.hash) return request(location.hash);
  const [id, h, auto] = get("last");
  if (map.has(id)) {
    if (isPart(map.get(id))) return enter("parts", "", id);
    await enter("elsa");
    await view(id, h, auto);
  }
}
start().catch((e) => {
  error(e);
  if (!info) {
    screen("start");
    $("file").disabled = true;
    $("status").textContent =
      "Хранилище недоступно. Закройте другие вкладки Werkstatt и откройте обычное окно браузера.";
  }
});
