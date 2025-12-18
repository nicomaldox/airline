import * as duckdb from "https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.30.0/+esm";
import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";
import {
  MONTHS, createTooltip,
  renderLeaderboard, renderHeatmap, renderPareto, renderCauses, renderTrend, renderActions,
  formatMetric
} from "./charts.js";

const els = {
  statusDot: document.getElementById("statusDot"),
  statusText: document.getElementById("statusText"),
  yearMin: document.getElementById("yearMin"),
  yearMax: document.getElementById("yearMax"),
  months: document.getElementById("months"),
  carrier: document.getElementById("carrier"),
  airport: document.getElementById("airport"),
  metric: document.getElementById("metric"),
  heatDim: document.getElementById("heatDim"),
  topN: document.getElementById("topN"),
  topNVal: document.getElementById("topNVal"),
  whatIf: document.getElementById("whatIf"),
  whatIfVal: document.getElementById("whatIfVal"),
  kpiCards: document.getElementById("kpiCards"),
  leaderboard: document.getElementById("leaderboard"),
  heatmap: document.getElementById("heatmap"),
  pareto: document.getElementById("pareto"),
  causes: document.getElementById("causes"),
  trend: document.getElementById("trend"),
  actions: document.getElementById("actions"),
  actionTableBody: document.querySelector("#actionTable tbody")
};

const tooltip = createTooltip();

const METRICS = [
  {label:"Delay rate (15+)", key:"delay_rate_15"},
  {label:"Total delay minutes", key:"arr_delay"},
  {label:"Delayed flights (15+)", key:"arr_del15"},
  {label:"Cancellation rate", key:"cancel_rate"},
  {label:"Diversion rate", key:"divert_rate"}
];

const CAUSE_DELAY_COLS = [
  {key:"carrier_delay", label:"Carrier"},
  {key:"weather_delay", label:"Weather"},
  {key:"nas_delay", label:"NAS"},
  {key:"security_delay", label:"Security"},
  {key:"late_aircraft_delay", label:"Late Aircraft"},
];

let db, conn;
let monthState = new Set(MONTHS.map(d=>d.m)); // all on

function setStatus(text, ok=null){
  els.statusText.textContent = text;
  if (ok === true){
    els.statusDot.classList.add("ok");
    els.statusDot.classList.remove("bad");
  } else if (ok === false){
    els.statusDot.classList.add("bad");
    els.statusDot.classList.remove("ok");
  }
}

function option(el, value, label){
  const o = document.createElement("option");
  o.value = value;
  o.textContent = label;
  el.appendChild(o);
}

function buildMonths(){
  els.months.innerHTML = "";
  for (const {m,name} of MONTHS){
    const pill = document.createElement("div");
    pill.className = "month-pill on";
    pill.textContent = name;
    pill.dataset.m = String(m);

    pill.addEventListener("click", ()=>{
      const mm = +pill.dataset.m;
      if (monthState.has(mm)){
        monthState.delete(mm);
        pill.classList.add("off"); pill.classList.remove("on");
      } else {
        monthState.add(mm);
        pill.classList.remove("off"); pill.classList.add("on");
      }
      if (monthState.size === 0){ // avoid empty filter
        monthState = new Set(MONTHS.map(d=>d.m));
        buildMonths();
      }
      renderAll();
    });

    pill.addEventListener("dblclick", ()=>{
      // isolate this month
      monthState = new Set([+pill.dataset.m]);
      buildMonths();
      // mark others off
      for (const node of els.months.children){
        const mm = +node.dataset.m;
        node.classList.toggle("off", !monthState.has(mm));
        node.classList.toggle("on", monthState.has(mm));
      }
      renderAll();
    });

    els.months.appendChild(pill);
  }
}

function getFilters(){
  const y0 = +els.yearMin.value;
  const y1 = +els.yearMax.value;
  const months = [...monthState].sort((a,b)=>a-b);

  const carrier = els.carrier.value;
  const airport = els.airport.value;

  return { y0, y1, months, carrier, airport };
}

function whereClause({y0,y1,months,carrier,airport}){
  const mList = months.join(",");
  let w = `WHERE year BETWEEN ${y0} AND ${y1} AND month IN (${mList})`;
  if (carrier !== "__ALL__") w += ` AND carrier = '${carrier.replaceAll("'","''")}'`;
  if (airport !== "__ALL__") w += ` AND airport = '${airport.replaceAll("'","''")}'`;
  return w;
}

async function q(sql){
  const res = await conn.query(sql);
  return res.toArray();
}

function renderKpis(k){
  // k: {flights, delayed, delay_min, cancelled, diverted, delay_rate, cancel_rate, divert_rate, controllable, external}
  const cards = [
    {t:"Arriving flights", v:d3.format(",")(Math.round(k.flights||0)), s:"Total flights in selection"},
    {t:"Delayed (15+) rate", v:d3.format(".2%")(k.delay_rate||0), s:`${d3.format(",")(Math.round(k.delayed||0))} delayed flights`},
    {t:"Total delay minutes", v:formatMetric(k.delay_min, "arr_delay"), s:`≈ ${(k.delay_min||0)/60_0 > 1000 ? ((k.delay_min||0)/60_000).toFixed(2)+"K" : ((k.delay_min||0)/60).toFixed(0)} hours`},
    {t:"Cancellation rate", v:d3.format(".2%")(k.cancel_rate||0), s:`${d3.format(",")(Math.round(k.cancelled||0))} cancelled`},
    {t:"Diversion rate", v:d3.format(".2%")(k.divert_rate||0), s:`${d3.format(",")(Math.round(k.diverted||0))} diverted`},
    {t:"Controllable minutes", v:formatMetric(k.controllable, "arr_delay"), s:"Carrier + Late Aircraft"},
    {t:"External minutes", v:formatMetric(k.external, "arr_delay"), s:"Weather + NAS + Security"},
  ];

  els.kpiCards.innerHTML = cards.map(c => `
    <div class="kpi">
      <div class="t">${c.t}</div>
      <div class="v">${c.v}</div>
      <div class="s">${c.s}</div>
    </div>
  `).join("");
}

function fillActionTable(rows, dim){
  els.actionTableBody.innerHTML = rows.map(r => `
    <tr>
      <td>${r.key}</td>
      <td>${d3.format(",")(Math.round(r.flights||0))}</td>
      <td>${formatMetric(r.controllable, "arr_delay")}</td>
      <td>${formatMetric(r.external, "arr_delay")}</td>
      <td>${formatMetric(r.total_delay, "arr_delay")}</td>
      <td><b>${formatMetric(r.whatif_saved, "arr_delay")}</b></td>
    </tr>
  `).join("");
}

async function initDuckDB(){
  setStatus("Initializing DuckDB…", null);

  const JSDELIVR_BUNDLES = duckdb.getJsDelivrBundles();
  const bundle = await duckdb.selectBundle(JSDELIVR_BUNDLES);

  const worker_url = URL.createObjectURL(
    new Blob([`importScripts("${bundle.mainWorker}");`], { type: "text/javascript" })
  );

  const worker = new Worker(worker_url);
  const logger = new duckdb.ConsoleLogger();

  db = new duckdb.AsyncDuckDB(logger, worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  URL.revokeObjectURL(worker_url);

  conn = await db.connect();

  setStatus("Loading CSV into DuckDB…", null);
  const resp = await fetch("./data/Airline_Delay_Cause.csv");
  if (!resp.ok) throw new Error("Failed to fetch CSV. Ensure server is running and file path is correct.");
  const buf = new Uint8Array(await resp.arrayBuffer());
  await db.registerFileBuffer("Airline_Delay_Cause.csv", buf);

  await conn.query(`
    CREATE OR REPLACE VIEW flights AS
    SELECT
      year::INT AS year,
      month::INT AS month,
      carrier::VARCHAR AS carrier,
      carrier_name::VARCHAR AS carrier_name,
      airport::VARCHAR AS airport,
      airport_name::VARCHAR AS airport_name,
      arr_flights::DOUBLE AS arr_flights,
      arr_del15::DOUBLE AS arr_del15,
      arr_cancelled::DOUBLE AS arr_cancelled,
      arr_diverted::DOUBLE AS arr_diverted,
      arr_delay::DOUBLE AS arr_delay,
      carrier_ct::DOUBLE AS carrier_ct,
      weather_ct::DOUBLE AS weather_ct,
      nas_ct::DOUBLE AS nas_ct,
      security_ct::DOUBLE AS security_ct,
      late_aircraft_ct::DOUBLE AS late_aircraft_ct,
      carrier_delay::DOUBLE AS carrier_delay,
      weather_delay::DOUBLE AS weather_delay,
      nas_delay::DOUBLE AS nas_delay,
      security_delay::DOUBLE AS security_delay,
      late_aircraft_delay::DOUBLE AS late_aircraft_delay
    FROM read_csv_auto('Airline_Delay_Cause.csv', HEADER=TRUE);
  `);

  setStatus("Preparing filters…", null);

  const years = (await q(`SELECT DISTINCT year FROM flights ORDER BY year`)).map(r=>r.year);
  const carriers = await q(`SELECT DISTINCT carrier FROM flights WHERE carrier IS NOT NULL ORDER BY carrier`);
  const airports = await q(`SELECT DISTINCT airport FROM flights WHERE airport IS NOT NULL ORDER BY airport`);

  // Year selects
  els.yearMin.innerHTML = ""; els.yearMax.innerHTML = "";
  for (const y of years){ option(els.yearMin, y, y); option(els.yearMax, y, y); }
  els.yearMin.value = years[0];
  els.yearMax.value = years[years.length-1];

  // Carrier select
  els.carrier.innerHTML = "";
  option(els.carrier, "__ALL__", "(All)");
  for (const r of carriers){ option(els.carrier, r.carrier, r.carrier); }

  // Airport select
  els.airport.innerHTML = "";
  option(els.airport, "__ALL__", "(All)");
  for (const r of airports){ option(els.airport, r.airport, r.airport); }

  // Metric select
  els.metric.innerHTML = "";
  for (const m of METRICS){ option(els.metric, m.key, m.label); }
  els.metric.value = "delay_rate_15";

  buildMonths();

  // Wire events
  for (const e of [els.yearMin, els.yearMax, els.carrier, els.airport, els.metric, els.heatDim]){
    e.addEventListener("change", renderAll);
  }
  els.topN.addEventListener("input", ()=>{
    els.topNVal.textContent = els.topN.value;
  });
  els.topN.addEventListener("change", renderAll);

  els.whatIf.addEventListener("input", ()=>{
    els.whatIfVal.textContent = els.whatIf.value;
  });
  els.whatIf.addEventListener("change", renderAll);

  setStatus("Ready", true);
}

function metricSqlExpr(metricKey){
  // for grouping results
  if (metricKey === "delay_rate_15") return "SUM(arr_del15)/NULLIF(SUM(arr_flights),0)";
  if (metricKey === "cancel_rate")   return "SUM(arr_cancelled)/NULLIF(SUM(arr_flights),0)";
  if (metricKey === "divert_rate")   return "SUM(arr_diverted)/NULLIF(SUM(arr_flights),0)";
  // otherwise sum
  return `SUM(${metricKey})`;
}

async function renderAll(){
  if (!conn) return;

  setStatus("Updating…", null);

  const filters = getFilters();
  // clamp invalid ranges
  if (filters.y0 > filters.y1){
    const t = filters.y0;
    els.yearMin.value = String(filters.y1);
    els.yearMax.value = String(t);
    return renderAll();
  }

  const w = whereClause(filters);
  const topN = +els.topN.value;
  const whatIfPct = +els.whatIf.value;
  const metricKey = els.metric.value;
  const metricLabel = METRICS.find(m=>m.key===metricKey)?.label ?? metricKey;

  const dim = els.heatDim.value; // airport or carrier

  // 1) KPIs
  const kpiRows = await q(`
    SELECT
      SUM(arr_flights) AS flights,
      SUM(arr_del15) AS delayed,
      SUM(arr_delay) AS delay_min,
      SUM(arr_cancelled) AS cancelled,
      SUM(arr_diverted) AS diverted,
      (SUM(arr_del15)/NULLIF(SUM(arr_flights),0)) AS delay_rate,
      (SUM(arr_cancelled)/NULLIF(SUM(arr_flights),0)) AS cancel_rate,
      (SUM(arr_diverted)/NULLIF(SUM(arr_flights),0)) AS divert_rate,
      (SUM(carrier_delay) + SUM(late_aircraft_delay)) AS controllable,
      (SUM(weather_delay) + SUM(nas_delay) + SUM(security_delay)) AS external
    FROM flights
    ${w};
  `);
  const k = kpiRows[0] || {};
  renderKpis(k);

  // 2) Leaderboard (by dim, metric)
  const lead = await q(`
    SELECT
      ${dim} AS key,
      SUM(arr_flights) AS flights,
      SUM(arr_del15) AS delayed,
      SUM(arr_delay) AS delay_min,
      (SUM(arr_del15)/NULLIF(SUM(arr_flights),0)) AS delay_rate_15,
      (SUM(arr_cancelled)/NULLIF(SUM(arr_flights),0)) AS cancel_rate,
      (SUM(arr_diverted)/NULLIF(SUM(arr_flights),0)) AS divert_rate,
      ${metricSqlExpr(metricKey)} AS value
    FROM flights
    ${w}
    GROUP BY 1
    ORDER BY value DESC NULLS LAST
    LIMIT ${topN};
  `);

  const leadFmt = lead.map(d => ({
    ...d,
    valueFmt: formatMetric(d.value, metricKey)
  }));

  renderLeaderboard(
    els.leaderboard,
    leadFmt,
    metricLabel,
    (pickedKey)=>{
      // drill-down: set the corresponding dropdown
      if (dim === "airport") els.airport.value = pickedKey;
      else els.carrier.value = pickedKey;
      renderAll();
    },
    tooltip
  );

  // 3) Heatmap (topN entities by total metric)
  const topEntities = await q(`
    SELECT ${dim} AS key, ${metricSqlExpr(metricKey)} AS score
    FROM flights
    ${w}
    GROUP BY 1
    ORDER BY score DESC NULLS LAST
    LIMIT ${topN};
  `);
  const entityList = topEntities.map(d=>d.key);

  const heat = await q(`
    SELECT ${dim} AS key, month AS month, ${metricSqlExpr(metricKey)} AS value
    FROM flights
    ${w} AND ${dim} IN (${entityList.map(v=>`'${String(v).replaceAll("'","''")}'`).join(",")})
    GROUP BY 1,2
    ORDER BY 1,2;
  `);

  const heatFmt = heat.map(d=>({
    ...d,
    valueFmt: formatMetric(d.value, metricKey)
  }));

  renderHeatmap(
    els.heatmap,
    heatFmt,
    entityList,
    metricLabel,
    (clickedMonth)=>{
      // toggle month in UI state
      if (monthState.has(clickedMonth)) monthState.delete(clickedMonth);
      else monthState.add(clickedMonth);
      if (monthState.size === 0) monthState = new Set(MONTHS.map(d=>d.m));
      // update pills UI classes
      for (const node of els.months.children){
        const mm = +node.dataset.m;
        node.classList.toggle("off", !monthState.has(mm));
        node.classList.toggle("on", monthState.has(mm));
      }
      renderAll();
    },
    tooltip
  );

  // 4) Pareto (top 30 by delay minutes, by selected dim)
  const pareto = await q(`
    SELECT ${dim} AS key, SUM(arr_delay) AS delay_min
    FROM flights
    ${w}
    GROUP BY 1
    ORDER BY delay_min DESC NULLS LAST
    LIMIT ${Math.min(40, topN)};
  `);
  renderPareto(els.pareto, pareto, dim, tooltip);

  // 5) Causes decomposition
  const causeRow = (await q(`
    SELECT
      SUM(carrier_delay) AS carrier_delay,
      SUM(weather_delay) AS weather_delay,
      SUM(nas_delay) AS nas_delay,
      SUM(security_delay) AS security_delay,
      SUM(late_aircraft_delay) AS late_aircraft_delay
    FROM flights
    ${w};
  `))[0] || {};

  const causes = CAUSE_DELAY_COLS.map(c => ({
    cause: c.label,
    minutes: +causeRow[c.key] || 0
  })).sort((a,b)=>b.minutes-a.minutes);

  renderCauses(els.causes, causes, tooltip);

  // 6) Seasonal trend (metric by year,month) + baseline quartiles in JS
  const ym = await q(`
    SELECT
      year, month,
      SUM(arr_flights) AS flights,
      SUM(arr_del15) AS delayed,
      SUM(arr_cancelled) AS cancelled,
      SUM(arr_diverted) AS diverted,
      SUM(arr_delay) AS delay_min
    FROM flights
    ${w}
    GROUP BY 1,2
    ORDER BY 1,2;
  `);

  // compute chosen metric value per row
  const series = ym.map(r => {
    const flights = +r.flights || 0;
    const delayed = +r.delayed || 0;
    const cancelled = +r.cancelled || 0;
    const diverted = +r.diverted || 0;
    const delay_min = +r.delay_min || 0;

    let value = 0;
    if (metricKey === "delay_rate_15") value = flights ? delayed / flights : 0;
    else if (metricKey === "cancel_rate") value = flights ? cancelled / flights : 0;
    else if (metricKey === "divert_rate") value = flights ? diverted / flights : 0;
    else if (metricKey === "arr_del15") value = delayed;
    else value = delay_min;

    return { year:+r.year, month:+r.month, value };
  });

  // baseline band by month across years: q1/median/q3
  const byMonth = d3.group(series, d=>d.month);
  const baseline = MONTHS.map(({m})=>{
    const arr = (byMonth.get(m) || []).map(d=>d.value).filter(Number.isFinite).sort((a,b)=>a-b);
    const q1 = d3.quantile(arr, 0.25) ?? 0;
    const med = d3.quantile(arr, 0.50) ?? 0;
    const q3 = d3.quantile(arr, 0.75) ?? 0;
    return {
      month:m, q1, med, q3,
      q1Fmt: formatMetric(q1, metricKey),
      medFmt: formatMetric(med, metricKey),
      q3Fmt: formatMetric(q3, metricKey),
    };
  });

  renderTrend(els.trend, series, baseline, tooltip);

  // 7) Action planner (controllable minutes)
  const actions = await q(`
    SELECT
      ${dim} AS key,
      SUM(arr_flights) AS flights,
      (SUM(carrier_delay) + SUM(late_aircraft_delay)) AS controllable,
      (SUM(weather_delay) + SUM(nas_delay) + SUM(security_delay)) AS external,
      SUM(arr_delay) AS total_delay,
      (SUM(carrier_delay) + SUM(late_aircraft_delay)) * (${whatIfPct}/100.0) AS whatif_saved
    FROM flights
    ${w}
    GROUP BY 1
    ORDER BY whatif_saved DESC NULLS LAST
    LIMIT ${Math.min(40, topN)};
  `);

  const actionsFmt = actions.map(d => ({
    ...d,
    value: d.whatif_saved,
    valueFmt: formatMetric(d.whatif_saved, "arr_delay")
  }));

  renderActions(
    els.actions,
    actionsFmt,
    `Saved minutes @ ${whatIfPct}%`,
    (pickedKey)=>{
      if (dim === "airport") els.airport.value = pickedKey;
      else els.carrier.value = pickedKey;
      renderAll();
    },
    tooltip
  );

  fillActionTable(actions, dim);

  setStatus("Ready", true);
}

(async function main(){
  try{
    await initDuckDB();
    els.topNVal.textContent = els.topN.value;
    els.whatIfVal.textContent = els.whatIf.value;
    await renderAll();
  } catch (err){
    console.error(err);
    setStatus("Error: " + err.message, false);
  }
})();
