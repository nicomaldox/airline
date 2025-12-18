import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";

export const MONTHS = [
  {m:1, name:"Jan"},{m:2, name:"Feb"},{m:3, name:"Mar"},{m:4, name:"Apr"},
  {m:5, name:"May"},{m:6, name:"Jun"},{m:7, name:"Jul"},{m:8, name:"Aug"},
  {m:9, name:"Sep"},{m:10,name:"Oct"},{m:11,name:"Nov"},{m:12,name:"Dec"}
];

export function createTooltip() {
  const tip = d3.select("#tooltip");
  function show(html, x, y){
    tip.html(html)
      .style("left", (x+12)+"px")
      .style("top", (y+12)+"px")
      .style("opacity", 1);
  }
  function hide(){ tip.style("opacity", 0); }
  return { show, hide };
}

function clear(el){ d3.select(el).selectAll("*").remove(); }

function fmtInt(x){ return d3.format(",")(Math.round(+x || 0)); }
function fmtPct(x){ return d3.format(".2%")(+x || 0); }
function fmtMin(x){
  const v = +x || 0;
  if (v >= 1e6) return (v/1e6).toFixed(2)+"M";
  if (v >= 1e3) return (v/1e3).toFixed(1)+"K";
  return Math.round(v).toString();
}

export function renderLeaderboard(el, data, metricLabel, onPick, tooltip){
  // data: [{key, value, flights, delayed, delay_min, delay_rate_15, cancel_rate, divert_rate}]
  clear(el);

  const margin = {top:28,right:12,bottom:16,left:130};
  const width = el.clientWidth || 700;
  const height = 520;

  const svg = d3.select(el).append("svg")
    .attr("viewBox", [0,0,width,height]);

  svg.append("text")
    .attr("x", margin.left).attr("y", 18)
    .attr("fill","#aab6c5").attr("font-size",12)
    .text(`Top entities by ${metricLabel} (click a bar to drill-down)`);

  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const y = d3.scaleBand()
    .domain(data.map(d=>d.key))
    .range([margin.top, margin.top+innerH])
    .padding(0.12);

  const x = d3.scaleLinear()
    .domain([0, d3.max(data, d=>d.value) || 1])
    .nice()
    .range([margin.left, margin.left+innerW]);

  svg.append("g")
    .attr("transform", `translate(0,${margin.top+innerH})`)
    .call(d3.axisBottom(x).ticks(6).tickSizeOuter(0))
    .call(g=>g.selectAll("text").attr("fill","#aab6c5"))
    .call(g=>g.selectAll("path,line").attr("stroke","#ffffff22"));

  svg.append("g")
    .attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).tickSizeOuter(0))
    .call(g=>g.selectAll("text").attr("fill","#e9eef6"))
    .call(g=>g.selectAll("path,line").attr("stroke","#ffffff22"));

  const bars = svg.append("g").selectAll("rect")
    .data(data)
    .join("rect")
      .attr("x", x(0))
      .attr("y", d=>y(d.key))
      .attr("height", y.bandwidth())
      .attr("width", d=>x(d.value)-x(0))
      .attr("rx", 8).attr("ry", 8)
      .attr("fill", "#7aa2ff")
      .style("cursor","pointer")
      .on("mousemove", (ev,d)=>{
        tooltip.show(`
          <b>${d.key}</b><br/>
          <div>Value: <b>${d.valueFmt}</b></div>
          <div>Flights: ${fmtInt(d.flights)}</div>
          <div>Delayed(15+): ${fmtInt(d.delayed)} (${fmtPct(d.delay_rate_15)})</div>
          <div>Delay minutes: ${fmtMin(d.delay_min)}</div>
          <div>Cancel rate: ${fmtPct(d.cancel_rate)} | Divert rate: ${fmtPct(d.divert_rate)}</div>
          <div style="margin-top:6px;color:#aab6c5">Click to filter</div>
        `, ev.clientX, ev.clientY);
      })
      .on("mouseleave", ()=>tooltip.hide())
      .on("click", (_,d)=>onPick(d.key));

  return svg.node();
}

export function renderHeatmap(el, data, entities, metricLabel, onPickCell, tooltip){
  // data: [{key, month, value}] for entities in entities list
  clear(el);

  const margin = {top:32,right:10,bottom:24,left:110};
  const width = el.clientWidth || 700;
  const rowH = 18;
  const height = margin.top + margin.bottom + Math.max(12, entities.length)*rowH;

  const svg = d3.select(el).append("svg").attr("viewBox",[0,0,width,height]);

  svg.append("text")
    .attr("x", margin.left).attr("y", 18)
    .attr("fill","#aab6c5").attr("font-size",12)
    .text(`Heatmap: entity × month (click a cell to toggle month filter)`);

  const months = MONTHS.map(d=>d.m);
  const x = d3.scaleBand().domain(months).range([margin.left, width-margin.right]).padding(0.06);
  const y = d3.scaleBand().domain(entities).range([margin.top, height-margin.bottom]).padding(0.08);

  const maxV = d3.max(data, d=>d.value) || 1;
  const color = d3.scaleSequential(d3.interpolateTurbo).domain([0, maxV]);

  svg.append("g")
    .attr("transform", `translate(0,${margin.top})`)
    .call(d3.axisTop(x).tickFormat(m=>MONTHS[m-1].name).tickSizeOuter(0))
    .call(g=>g.selectAll("text").attr("fill","#aab6c5"))
    .call(g=>g.selectAll("path,line").attr("stroke","#ffffff22"));

  svg.append("g")
    .attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).tickSizeOuter(0))
    .call(g=>g.selectAll("text").attr("fill","#e9eef6"))
    .call(g=>g.selectAll("path,line").attr("stroke","#ffffff22"));

  const map = new Map(data.map(d=>[`${d.key}|${d.month}`, d.value]));

  const cells = [];
  for (const e of entities){
    for (const m of months){
      cells.push({key:e, month:m, value: map.get(`${e}|${m}`) ?? 0});
    }
  }

  svg.append("g")
    .selectAll("rect")
    .data(cells)
    .join("rect")
      .attr("x", d=>x(d.month))
      .attr("y", d=>y(d.key))
      .attr("width", x.bandwidth())
      .attr("height", y.bandwidth())
      .attr("rx", 4).attr("ry", 4)
      .attr("fill", d=>color(d.value))
      .style("cursor","pointer")
      .on("mousemove",(ev,d)=>{
        tooltip.show(`
          <b>${d.key}</b> — ${MONTHS[d.month-1].name}<br/>
          <div>${metricLabel}: <b>${d.valueFmt}</b></div>
          <div style="margin-top:6px;color:#aab6c5">Click: toggle this month</div>
        `, ev.clientX, ev.clientY);
      })
      .on("mouseleave", ()=>tooltip.hide())
      .on("click", (_,d)=>onPickCell(d.month));

  return svg.node();
}

export function renderPareto(el, data, dimLabel, tooltip){
  // data: [{key, delay_min}] already sorted desc
  clear(el);

  const margin = {top:30,right:50,bottom:70,left:52};
  const width = el.clientWidth || 700;
  const height = 420;

  const svg = d3.select(el).append("svg").attr("viewBox",[0,0,width,height]);

  svg.append("text")
    .attr("x", margin.left).attr("y", 18)
    .attr("fill","#aab6c5").attr("font-size",12)
    .text(`Pareto: top ${dimLabel}s by delay minutes (bars) + cumulative share (line)`);

  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const x = d3.scaleBand()
    .domain(data.map(d=>d.key))
    .range([margin.left, margin.left+innerW])
    .padding(0.15);

  const y = d3.scaleLinear()
    .domain([0, d3.max(data, d=>d.delay_min) || 1]).nice()
    .range([margin.top+innerH, margin.top]);

  const total = d3.sum(data, d=>d.delay_min) || 1;
  let c = 0;
  const cum = data.map(d => (c += d.delay_min) / total);

  const y2 = d3.scaleLinear().domain([0,1]).range([margin.top+innerH, margin.top]);

  svg.append("g")
    .attr("transform", `translate(0,${margin.top+innerH})`)
    .call(d3.axisBottom(x).tickSizeOuter(0))
    .call(g=>g.selectAll("text")
      .attr("transform","rotate(-35)")
      .style("text-anchor","end")
      .attr("fill","#aab6c5"))
    .call(g=>g.selectAll("path,line").attr("stroke","#ffffff22"));

  svg.append("g")
    .attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).ticks(6).tickSizeOuter(0))
    .call(g=>g.selectAll("text").attr("fill","#aab6c5"))
    .call(g=>g.selectAll("path,line").attr("stroke","#ffffff22"));

  svg.append("g")
    .attr("transform", `translate(${width-margin.right},0)`)
    .call(d3.axisRight(y2).ticks(5).tickFormat(d3.format(".0%")).tickSizeOuter(0))
    .call(g=>g.selectAll("text").attr("fill","#aab6c5"))
    .call(g=>g.selectAll("path,line").attr("stroke","#ffffff22"));

  svg.append("g")
    .selectAll("rect")
    .data(data)
    .join("rect")
      .attr("x", d=>x(d.key))
      .attr("y", d=>y(d.delay_min))
      .attr("width", x.bandwidth())
      .attr("height", d=>y(0)-y(d.delay_min))
      .attr("fill","#7aa2ff")
      .attr("rx",6).attr("ry",6)
      .on("mousemove",(ev,d)=>{
        tooltip.show(`<b>${d.key}</b><br/>Delay minutes: <b>${fmtMin(d.delay_min)}</b>`, ev.clientX, ev.clientY);
      })
      .on("mouseleave", ()=>tooltip.hide());

  const line = d3.line()
    .x((d,i)=>x(data[i].key) + x.bandwidth()/2)
    .y((d)=>y2(d));

  svg.append("path")
    .datum(cum)
    .attr("fill","none")
    .attr("stroke","#fbbf24")
    .attr("stroke-width",2)
    .attr("d", line);

  svg.append("g")
    .selectAll("circle")
    .data(cum)
    .join("circle")
      .attr("cx",(d,i)=>x(data[i].key)+x.bandwidth()/2)
      .attr("cy",d=>y2(d))
      .attr("r",3)
      .attr("fill","#fbbf24");

  return svg.node();
}

export function renderCauses(el, data, tooltip){
  // data: [{cause, minutes}]
  clear(el);

  const margin = {top:28,right:12,bottom:18,left:140};
  const width = el.clientWidth || 700;
  const height = 360;

  const svg = d3.select(el).append("svg").attr("viewBox",[0,0,width,height]);

  svg.append("text")
    .attr("x", margin.left).attr("y", 18)
    .attr("fill","#aab6c5").attr("font-size",12)
    .text("Delay minutes by cause (within selection)");

  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const y = d3.scaleBand().domain(data.map(d=>d.cause)).range([margin.top, margin.top+innerH]).padding(0.12);
  const x = d3.scaleLinear().domain([0, d3.max(data,d=>d.minutes)||1]).nice().range([margin.left, margin.left+innerW]);

  svg.append("g")
    .attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).tickSizeOuter(0))
    .call(g=>g.selectAll("text").attr("fill","#e9eef6"))
    .call(g=>g.selectAll("path,line").attr("stroke","#ffffff22"));

  svg.append("g")
    .attr("transform", `translate(0,${margin.top+innerH})`)
    .call(d3.axisBottom(x).ticks(6).tickSizeOuter(0))
    .call(g=>g.selectAll("text").attr("fill","#aab6c5"))
    .call(g=>g.selectAll("path,line").attr("stroke","#ffffff22"));

  svg.append("g")
    .selectAll("rect")
    .data(data)
    .join("rect")
      .attr("x", x(0))
      .attr("y", d=>y(d.cause))
      .attr("height", y.bandwidth())
      .attr("width", d=>x(d.minutes)-x(0))
      .attr("fill","#7aa2ff")
      .attr("rx",8).attr("ry",8)
      .on("mousemove",(ev,d)=>{
        tooltip.show(`<b>${d.cause}</b><br/>Minutes: <b>${fmtMin(d.minutes)}</b>`, ev.clientX, ev.clientY);
      })
      .on("mouseleave", ()=>tooltip.hide());

  return svg.node();
}

export function renderTrend(el, series, baseline, tooltip){
  /**
   * series: [{year, month, value}]
   * baseline: [{month, q1, med, q3}]
   */
  clear(el);

  const margin = {top:28,right:14,bottom:26,left:52};
  const width = el.clientWidth || 700;
  const height = 450;

  const svg = d3.select(el).append("svg").attr("viewBox",[0,0,width,height]);

  svg.append("text")
    .attr("x", margin.left).attr("y", 18)
    .attr("fill","#aab6c5").attr("font-size",12)
    .text("Baseline band (Q1–Q3) + median + yearly lines");

  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;

  const x = d3.scaleLinear().domain([1,12]).range([margin.left, margin.left+innerW]);

  const maxY = d3.max([
    d3.max(series, d=>d.value)||0,
    d3.max(baseline, d=>d.q3)||0
  ]) || 1;

  const y = d3.scaleLinear().domain([0, maxY]).nice().range([margin.top+innerH, margin.top]);

  svg.append("g")
    .attr("transform", `translate(0,${margin.top+innerH})`)
    .call(d3.axisBottom(x).ticks(12).tickFormat(m=>MONTHS[m-1].name).tickSizeOuter(0))
    .call(g=>g.selectAll("text").attr("fill","#aab6c5"))
    .call(g=>g.selectAll("path,line").attr("stroke","#ffffff22"));

  svg.append("g")
    .attr("transform", `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).ticks(6).tickSizeOuter(0))
    .call(g=>g.selectAll("text").attr("fill","#aab6c5"))
    .call(g=>g.selectAll("path,line").attr("stroke","#ffffff22"));

  // Baseline band
  const area = d3.area()
    .x(d=>x(d.month))
    .y0(d=>y(d.q1))
    .y1(d=>y(d.q3))
    .curve(d3.curveMonotoneX);

  svg.append("path")
    .datum(baseline)
    .attr("d", area)
    .attr("fill", "#7aa2ff33");

  const medLine = d3.line()
    .x(d=>x(d.month))
    .y(d=>y(d.med))
    .curve(d3.curveMonotoneX);

  svg.append("path")
    .datum(baseline)
    .attr("d", medLine)
    .attr("fill","none")
    .attr("stroke","#7aa2ff")
    .attr("stroke-width",2);

  // Yearly lines
  const byYear = d3.group(series, d=>d.year);
  const line = d3.line()
    .x(d=>x(d.month))
    .y(d=>y(d.value))
    .curve(d3.curveMonotoneX);

  for (const [yr, arr] of byYear){
    const sorted = arr.slice().sort((a,b)=>a.month-b.month);
    svg.append("path")
      .datum(sorted)
      .attr("d", line)
      .attr("fill","none")
      .attr("stroke","#fbbf24")
      .attr("stroke-width",1.2)
      .attr("opacity",0.35);
  }

  // Hover points (baseline median)
  svg.append("g").selectAll("circle")
    .data(baseline)
    .join("circle")
      .attr("cx", d=>x(d.month))
      .attr("cy", d=>y(d.med))
      .attr("r", 3)
      .attr("fill","#7aa2ff")
      .on("mousemove",(ev,d)=>{
        tooltip.show(`
          <b>${MONTHS[d.month-1].name}</b><br/>
          Q1: ${d.q1Fmt}<br/>Median: <b>${d.medFmt}</b><br/>Q3: ${d.q3Fmt}
        `, ev.clientX, ev.clientY);
      })
      .on("mouseleave", ()=>tooltip.hide());

  return svg.node();
}

export function renderActions(el, data, metricLabel, onPick, tooltip){
  // same bar style as leaderboard
  return renderLeaderboard(el, data, metricLabel, onPick, tooltip);
}

// Export helpers
export function formatMetric(value, metricKey){
  if (metricKey === "delay_rate_15" || metricKey === "cancel_rate" || metricKey === "divert_rate") return fmtPct(value);
  if (metricKey === "arr_delay" || metricKey.endsWith("_delay") || metricKey.includes("minutes")) return fmtMin(value);
  return fmtInt(value);
}
