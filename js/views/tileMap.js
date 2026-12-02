// C. States: tile grid map + scrollable ranked list
//
// Shows:  one equal square per state at (tileRow, tileCol) from states.csv, shaded in 5
//         equal-count blues (each shade holds about the same number of states) by
//         display.mapMeasure:
//           perMillion        breaches per million residents (2025 population)
//           count             breaches
//           peoplePerResident people affected per resident
//         Below it, all 52 states ranked by the same measure as thin bars, with a line
//         for the US rate; selected states are highlighted and scrolled into view.
//         Selected states: bold outline; neighbors included by "+ neighbors": dashed.
// Reads:  select(["region"]) (the view ignores its own region filter, so every state
//         stays colored), data.states, state.filters.region, state.display.mapMeasure.
// Writes: filters.region (click a tile or a bar: click = only that state, click again =
//         clear, Shift/Ctrl/Cmd-click = add/remove); display.mapMeasure;
//         hover: the hovered state, for the other views (after HOVER_DELAY).
// Note:   values are counted by the reporting organization's state, not where patients
//         live (Change Healthcare's 192.7M counts for Minnesota).
// Tasks:  U3T1, U3T3; picks the region for User 1.

import { setupPanel, segmented, tooltip, fmtInt } from "./_panel.js";
import { COLORS } from "../constants.js";
import { regionSets, dateRangeLabel } from "../filters.js";
import { isAdditive } from "../actions.js";

const d3 = window.d3;

const HOVER_DELAY = 250;   // ms, same as the timeline with nothing selected
const TILE_GAP = 3;

// 5 shades sampled from the sequential blue ramp (light -> dark).
const ramp = d3.piecewise(d3.interpolateLab, COLORS.seq);
const SHADES = [0.06, 0.3, 0.52, 0.75, 1].map(ramp);

const fmtPeople = (n) => d3.format(".3~s")(n).replace("G", "B");
const ordinal = (n) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

const MEASURES = {
  perMillion: {
    label: "Per million",
    title: "Breaches per million residents",
    value: (d) => (d.n / d.population) * 1e6,
    us: (t) => (t.n / t.population) * 1e6,
    usLabel: "US",
    fmt: (v) => d3.format(".1f")(v),
  },
  count: {
    label: "Breaches",
    title: "Breaches reported",
    value: (d) => d.n,
    us: (t, k) => t.n / k,
    usLabel: "Avg state",
    fmt: (v) => d3.format(",.0f")(v),
  },
  peoplePerResident: {
    label: "People per resident",
    title: "People affected per resident",
    value: (d) => d.people / d.population,
    us: (t) => t.people / t.population,
    usLabel: "US",
    fmt: (v) => (v >= 10 ? d3.format(".1f")(v) : d3.format(".2f")(v)),
  },
};

export function create(el, { data, actions, hover }) {
  const SOURCE = "tileMap";
  const body = setupPanel(el, "C. States");
  const header = d3.select(el).select(".panel-header").classed("tm-header", true);
  const measureToggle = segmented(header.node(),
    Object.entries(MEASURES).map(([value, m]) => ({ value, label: m.label })),
    (v) => actions.setDisplay("mapMeasure", v, SOURCE), "Map measure");

  const root = d3.select(body).classed("tm-body", true);
  const svg = root.append("svg").attr("class", "tm-svg").attr("role", "img");
  const gTiles = svg.append("g");
  const legend = root.append("div").attr("class", "tm-legend");
  const list = root.append("div").attr("class", "tm-list").attr("role", "list");
  const listHead = list.append("div").attr("class", "rk-head");
  const listRows = list.append("div").attr("class", "rk-rows");
  root.append("p").attr("class", "tm-caption")
    .text("Counted by the reporting organization's state, not where patients live (e.g., Change Healthcare's 192.7M counts for Minnesota).");

  const maxRow = d3.max(data.states, (s) => s.tileRow);
  const maxCol = d3.max(data.states, (s) => s.tileCol);
  const tip = tooltip();

  let model = null;
  let lastPickedKey = "";
  let hoverCode = null;
  let hoverTimer = null;
  let lastPointer = null;

  // ----- Hover (tiles and rows share it) -----
  function enter(code, event) {
    lastPointer = event;
    if (code === hoverCode) return tip.move(event);
    leave();
    hoverCode = code;
    gTiles.selectAll("g.tile").classed("is-hover", (d) => d.code === code);
    listRows.selectAll(".rk-row").classed("is-hover", (d) => d.code === code);
    hoverTimer = setTimeout(() => {
      const d = model.byCode.get(code);
      hover.set({ source: SOURCE, label: d.name, test: (b) => b.state === code });
      tip.show((div) => buildTip(div, d), lastPointer);
    }, HOVER_DELAY);
  }
  function move(event) {
    lastPointer = event;
    tip.move(event);
  }
  function leave() {
    clearTimeout(hoverTimer);
    hoverTimer = null;
    hoverCode = null;
    gTiles.selectAll("g.tile").classed("is-hover", false);
    listRows.selectAll(".rk-row").classed("is-hover", false);
    tip.hide();
    hover.clear(SOURCE);
  }

  function buildTip(div, d) {
    const m = MEASURES[model.measure];
    div.append("div").attr("class", "tt-title").text(d.picked ? `${d.name} (selected)` : d.name);
    const row = (value, label) => {
      const r = div.append("div").attr("class", "tt-row");
      r.append("span").attr("class", "tt-value").text(value);
      r.append("span").attr("class", "tt-label").text(label);
    };
    row(m.fmt(d.value), `${m.title.toLowerCase()} · ${ordinal(d.rank)} of ${model.rows.length}`);
    row(m.fmt(model.us), `${m.usLabel === "US" ? "US" : "average state"}`);
    div.append("div").attr("class", "tt-section").text(model.periodLabel);
    row(fmtInt(d.n), d.n === 1 ? "breach" : "breaches");
    row(fmtPeople(d.people), "people affected");
    row(fmtPeople(d.population), `residents (${d.popYear})`);
  }

  // ----- Draw the tile grid -----
  function drawMap() {
    if (!model) return;
    const width = Math.max(240, body.clientWidth);
    const size = Math.floor((width - TILE_GAP * maxCol) / (maxCol + 1));
    const height = (maxRow + 1) * size + maxRow * TILE_GAP;
    svg.attr("width", width).attr("height", height).attr("viewBox", `0 0 ${width} ${height}`)
      .attr("aria-label", `Tile map of ${MEASURES[model.measure].title.toLowerCase()} by state`);
    const offsetX = Math.floor((width - ((maxCol + 1) * size + maxCol * TILE_GAP)) / 2);

    const tiles = gTiles.selectAll("g.tile").data(model.rows, (d) => d.code).join((enterSel) => {
      const g = enterSel.append("g").attr("class", "tile");
      g.append("rect").attr("class", "tile-fill");
      g.append("rect").attr("class", "tile-outline");
      g.append("text").attr("class", "tile-label");
      g.on("pointerenter", (event, d) => enter(d.code, event))
        .on("pointermove", move)
        .on("pointerleave", leave)
        .on("click", (event, d) => actions.clickRegion(d.code, isAdditive(event), SOURCE));
      return g;
    });
    tiles.attr("transform", (d) => `translate(${offsetX + d.tileCol * (size + TILE_GAP)},${d.tileRow * (size + TILE_GAP)})`)
      .classed("is-picked", (d) => d.picked)
      .classed("is-neighbor", (d) => d.neighbor);
    tiles.select(".tile-fill").attr("width", size).attr("height", size).attr("rx", 3).attr("fill", (d) => d.color);
    // Selection outlines sit inside the tile so they never cover a neighbor.
    tiles.select(".tile-outline").attr("x", 1.25).attr("y", 1.25)
      .attr("width", size - 2.5).attr("height", size - 2.5).attr("rx", 2);
    tiles.select(".tile-label").attr("x", size / 2).attr("y", size / 2).attr("dy", "0.35em")
      .attr("fill", (d) => (d3.lab(d.color).l < 58 ? "#fff" : COLORS.ink))
      .style("font-size", `${Math.max(9, Math.min(12, size * 0.33))}px`)
      .text((d) => d.code);
  }

  // ----- Legend: the 5 shades with their ranges -----
  function drawLegend() {
    const m = MEASURES[model.measure];
    const edges = [model.extent[0], ...model.scale.quantiles(), model.extent[1]];
    const items = SHADES.map((color, i) => ({ color, lo: edges[i], hi: edges[i + 1] }))
      .filter((d, i, all) => i === 0 || d.lo !== all[i - 1].lo || d.hi !== all[i - 1].hi);
    legend.selectAll("span.lg-title").data([null]).join("span").attr("class", "lg-title").text(model.measureTitle);
    legend.selectAll("span.lg-bin").data(items).join((e) => {
      const s = e.append("span").attr("class", "lg-bin");
      s.append("span").attr("class", "lg-swatch");
      s.append("span").attr("class", "lg-range");
      return s;
    })
      .call((s) => s.select(".lg-swatch").style("background", (d) => d.color))
      .call((s) => s.select(".lg-range").text((d) => (m.fmt(d.lo) === m.fmt(d.hi) ? m.fmt(d.lo) : `${m.fmt(d.lo)}–${m.fmt(d.hi)}`)));
  }

  // ----- Ranked list -----
  function drawList() {
    const m = MEASURES[model.measure];
    const max = d3.max(model.rows, (d) => d.value) || 1;
    const usPct = Math.min(100, (model.us / max) * 100);
    listHead.selectAll("*").remove();
    listHead.append("span").attr("class", "rk-rank").text("#");
    listHead.append("span").attr("class", "rk-name").text("State");
    const hb = listHead.append("span").attr("class", "rk-bar");
    hb.append("span").attr("class", "rk-us-label").style("left", `${usPct}%`).text(`${m.usLabel} ${m.fmt(model.us)}`);
    listHead.append("span").attr("class", "rk-val").text("");

    const ranked = [...model.rows].sort((a, b) => a.rank - b.rank);
    listRows.selectAll("button.rk-row").data(ranked, (d) => d.code).join((e) => {
      const r = e.append("button").attr("type", "button").attr("class", "rk-row").attr("role", "listitem");
      r.append("span").attr("class", "rk-rank");
      const name = r.append("span").attr("class", "rk-name");
      name.append("span").attr("class", "rk-name-text");
      name.append("span").attr("class", "rk-tag");
      const bar = r.append("span").attr("class", "rk-bar");
      bar.append("span").attr("class", "rk-fill");
      bar.append("span").attr("class", "rk-us");
      r.append("span").attr("class", "rk-val");
      r.on("pointerenter", (event, d) => enter(d.code, event))
        .on("pointermove", move)
        .on("pointerleave", leave)
        .on("click", (event, d) => actions.clickRegion(d.code, isAdditive(event), SOURCE));
      return r;
    })
      .classed("is-picked", (d) => d.picked)
      .classed("is-neighbor", (d) => d.neighbor)
      .attr("aria-pressed", (d) => d.picked)
      .attr("aria-label", (d) => `${d.name}: ${m.fmt(d.value)}, ${ordinal(d.rank)}`)
      .call((r) => r.select(".rk-rank").text((d) => d.rank))
      .call((r) => r.select(".rk-name-text").text((d) => d.name))
      .call((r) => r.select(".rk-tag").text((d) => (d.neighbor ? "neighbor" : "")))
      .call((r) => r.select(".rk-fill").style("width", (d) => `${(d.value / max) * 100}%`))
      .call((r) => r.select(".rk-us").style("left", `${usPct}%`))
      .call((r) => r.select(".rk-val").text((d) => m.fmt(d.value)))
      .order();

    // Scroll the first selected state into view when the selection changes.
    // The key includes ranks, so the list also follows a selected state that moves.
    const picked = ranked.filter((d) => d.picked || d.neighbor);
    const key = picked.map((d) => `${d.code}${d.rank}`).join(",") + "|" + model.measure;
    if (key !== lastPickedKey) {
      lastPickedKey = key;
      const first = ranked.find((d) => d.picked);
      if (first) {
        const node = listRows.selectAll("button.rk-row").filter((d) => d.code === first.code).node();
        const box = list.node();
        box.scrollTop = Math.max(0, node.offsetTop - box.clientHeight / 2 + node.offsetHeight / 2);
      }
    }
  }

  const ro = new ResizeObserver(() => drawMap());
  ro.observe(body);

  return {
    update({ state, select }) {
      const measure = state.display.mapMeasure;
      const m = MEASURES[measure];
      const rowsIn = select(["region"]);
      const byState = d3.rollup(rowsIn, (v) => ({ n: v.length, people: d3.sum(v, (d) => d.people) }), (d) => d.state);
      const { picked, neighbors } = regionSets(state.filters.region, data.stateByCode);

      const rows = data.states.map((s) => {
        const agg = byState.get(s.code) ?? { n: 0, people: 0 };
        const d = { ...s, ...agg, picked: picked.has(s.code), neighbor: neighbors.has(s.code) };
        d.value = m.value(d);
        return d;
      });
      // Rank: 1 = highest; ties share the better rank's order by name.
      [...rows].sort((a, b) => d3.descending(a.value, b.value) || d3.ascending(a.name, b.name))
        .forEach((d, i) => { d.rank = i + 1; });

      const values = rows.map((d) => d.value);
      const scale = d3.scaleQuantile().domain(values).range(SHADES);
      for (const d of rows) d.color = scale(d.value);

      const totals = {
        n: d3.sum(rows, (d) => d.n), people: d3.sum(rows, (d) => d.people), population: d3.sum(rows, (d) => d.population),
      };
      const period = state.filters.dateRange ? dateRangeLabel(state.filters.dateRange) : "all years";
      model = {
        measure, rows, scale, extent: d3.extent(values), us: m.us(totals, rows.length),
        byCode: new Map(rows.map((d) => [d.code, d])),
        periodLabel: state.filters.dateRange ? dateRangeLabel(state.filters.dateRange) : "All years",
        measureTitle: `${m.title}, ${period}`,
      };

      measureToggle.set(measure);
      leave();
      drawMap();
      drawLegend();
      drawList();
    },
  };
}
