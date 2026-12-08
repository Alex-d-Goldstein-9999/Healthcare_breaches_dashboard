// C. States: tile grid map + scrollable ranked list
//
// Shows:  toolbar: "+ Neighbors" and "Select regions" on the left; on the right two toggles,
//         Breaches | People affected and Total | Per capita, pick one of four measures.
//         One equal square per state at (tileRow, tileCol) from states.csv, shaded on a
//         continuous log scale (each step darker ≈ twice the value; 0 = white tile with a
//         grey outline) by display.mapMeasure:
//           count             total breaches
//           perMillion        breaches per million residents (2025 population)
//           people            total people affected
//           peoplePerResident breached records (people affected) per resident
//         Below it, all 52 states ranked by the same measure as thin bars, with a line
//         for the US rate; selected states are highlighted and kept scrolled into view.
//         Selected states: cased outline (dark line on a white band, visible on every shade);
//         neighbors included by "+ Neighbors": the same, dashed. While "+ Neighbors" is on,
//         hovering a state instantly spotlights it and its real neighbors (from states.csv),
//         and a note by the title says touching tiles aren't always neighbors.
//         "Select regions" outlines the 4 Census regions; hovering spotlights one; clicking
//         adds it, clicking a selected one removes it (several allowed). The mode stays on
//         until the user clicks the button again (or presses Escape).
// Reads:  select(["region"]) (the view ignores its own region filter, so every state
//         stays colored), data.states, state.filters.region, state.display.mapMeasure.
// Writes: filters.region: click a tile or bar = only that state, click again = clear,
//           Shift/Ctrl/Cmd-click = add/remove; drag a box = every state it touches
//           (snaps live, like the timeline), Shift-drag adds to the selection;
//         filters.region.withNeighbors ("+ Neighbors"); display.mapMeasure;
//         hover: the hovered state, for the other views (after HOVER_DELAY).
// Note:   values are counted by the reporting organization's state, not where patients live.
// Tasks:  U3T1, U3T3; picks the region for User 1.

import { fitHint, setupPanel, segmented, tooltip, fmtInt } from "./_panel.js";
import { COLORS, CENSUS_REGIONS } from "../constants.js";
import { regionSets, dateRangeLabel } from "../filters.js";
import { isAdditive } from "../actions.js";

const d3 = window.d3;

const HOVER_DELAY = 250;   // ms, same as the timeline with nothing selected
const TILE_GAP = 3;
const PAD = 3;             // room around the grid for region outlines

// Continuous log color over the sequential blue ramp (light -> dark). A state with no
// breaches under the current filters gets its own light grey, since log(0) has no shade.
const ramp = d3.piecewise(d3.interpolateLab, COLORS.seq);
// The smallest non-zero value starts at a clearly visible blue (not near-white), so a
// state with 1 breach never looks like one with none; it still darkens smoothly from there.
const LOW = 0.22;
const rampC = (t) => ramp(0.06 + 0.94 * (LOW + (1 - LOW) * t));
// No breaches at all: a white tile with a thin grey outline ("nothing here").
const ZERO = "#ffffff";

function makeColor(values) {
  const pos = values.filter((v) => v > 0);
  const hasZero = pos.length < values.length;
  if (!pos.length) return { color: () => ZERO, scale: null, hasZero };
  let [lo, hi] = d3.extent(pos);
  if (hi === lo) hi = lo * 1.0001;
  const scale = d3.scaleSequentialLog(rampC).domain([lo, hi]);
  return { color: (v) => (v > 0 ? scale(v) : ZERO), scale, lo, hi, hasZero };
}

const fmtPeople = (n) => d3.format(".3~s")(n).replace("G", "B");
const ordinal = (n) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

// Tab order = object order.
const MEASURES = {
  count: {
    label: "Total breaches",
    title: "Breaches reported",
    value: (d) => d.n,
    us: (t, k) => t.n / k,
    usLabel: "Avg state",
    fmt: (v) => d3.format(",.0f")(v),
  },
  people: {
    label: "People affected",
    title: "People affected",
    value: (d) => d.people,
    us: (t, k) => t.people / k,
    usLabel: "Avg state",
    fmt: (v) => fmtPeople(v),
  },
  perMillion: {
    label: "Per million",
    title: "Breaches per million residents",
    value: (d) => (d.n / d.population) * 1e6,
    us: (t) => (t.n / t.population) * 1e6,
    usLabel: "US",
    fmt: (v) => (v > 0 && v < 1 ? d3.format(".2~g")(v) : d3.format(".1f")(v)),
  },
  peoplePerResident: {
    label: "Per resident",
    title: "Breached records per resident",
    value: (d) => d.people / d.population,
    us: (t) => t.people / t.population,
    usLabel: "US",
    fmt: (v) => (v >= 10 ? d3.format(".1f")(v) : d3.format(".2f")(v)),
  },
};

export function create(el, { data, actions, hover }) {
  const SOURCE = "tileMap";
  const body = setupPanel(el, "States");
  // Shown only while "+ Neighbors" is on.
  const nbrNote = d3.select(el).select(".panel-header").append("span").attr("class", "panel-note tm-nbr-note");
  // Hint, shown until a state is picked (and again after clearing). One note at a time: the
  // neighbors note takes precedence. In region mode, a click picks a whole region.
  const hint = d3.select(el).select(".panel-header").append("span").attr("class", "panel-note view-hint");
  const setHint = fitHint(hint.node());
  const showHint = () => setHint(model && !model.pickedCodes.length && !model.withNeighbors,
    regionMode ? ["Click a region to filter"] : ["Click or drag across states to filter", "Click or drag to filter"]);

  // ----- Toolbar -----
  const root = d3.select(body).classed("tm-body", true);
  const toolbar = root.append("div").attr("class", "tm-toolbar");
  const nbrBtn = toolbar.append("button").attr("type", "button").attr("class", "tm-btn").text("+ Neighbors")
    .on("click", () => actions.setWithNeighbors(!model.withNeighbors, SOURCE));
  const regionBtn = toolbar.append("button").attr("type", "button").attr("class", "tm-btn").text("Select regions")
    .on("click", () => setRegionMode(!regionMode));
  // Two small toggles pick one of four measures (state.display.mapMeasure):
  //   Breaches + Total = count           Breaches + Per capita = perMillion
  //   People affected + Total = people   People affected + Per capita = peoplePerResident
  const MEASURE_OF = { breaches: { total: "count", capita: "perMillion" }, people: { total: "people", capita: "peoplePerResident" } };
  const whatOf = (m) => (m === "count" || m === "perMillion" ? "breaches" : "people");
  const howOf = (m) => (m === "count" || m === "people" ? "total" : "capita");
  // Thin grey line centered between the buttons and the toggles; hidden when the
  // toggles wrap onto their own row (narrow screens).
  const sep = toolbar.append("span").attr("class", "tm-sep").attr("aria-hidden", "true");
  const measureBox = toolbar.append("div").attr("class", "tm-measure");
  const whatToggle = segmented(measureBox.node(), [
    { value: "breaches", label: "Breaches" }, { value: "people", label: "People affected" },
  ], (v) => actions.setDisplay("mapMeasure", MEASURE_OF[v][howOf(model.measure)], SOURCE), "What to map");
  const howToggle = segmented(measureBox.node(), [
    { value: "total", label: "Total" }, { value: "capita", label: "Per capita" },
  ], (v) => actions.setDisplay("mapMeasure", MEASURE_OF[whatOf(model.measure)][v], SOURCE), "Total or per capita");

  const fitToolbar = () => {
    toolbar.classed("is-wrapped", false);
    const wrapped = measureBox.node().offsetTop > nbrBtn.node().offsetTop + 2;
    toolbar.classed("is-wrapped", wrapped);
  };
  new ResizeObserver(fitToolbar).observe(toolbar.node());

  const svg = root.append("svg").attr("class", "tm-svg").attr("role", "img");
  const gTiles = svg.append("g").attr("class", "tm-tiles");
  const gRegions = svg.append("g").attr("class", "tm-regions");
  const gBrush = svg.append("g").attr("class", "tm-brush");
  const legend = root.append("div").attr("class", "tm-legend");
  const list = root.append("div").attr("class", "tm-list").attr("role", "list");
  const listHead = list.append("div").attr("class", "rk-head");
  const listRows = list.append("div").attr("class", "rk-rows");
  root.append("p").attr("class", "tm-caption")
    .text("Counted by the reporting organization's state, not where patients live.");

  const maxRow = d3.max(data.states, (s) => s.tileRow);
  const maxCol = d3.max(data.states, (s) => s.tileCol);
  const regionOf = new Map(CENSUS_REGIONS.flatMap((r) => r.states.map((s) => [s, r])));
  const tip = tooltip();

  let model = null;
  let geo = null;            // tile grid geometry from the last draw
  let regionMode = false;
  let prevPicked = new Set();   // selection at the last draw, to see what was just added
  let focusCode = null;         // the state the ranked list centers on
  let lastFocusKey = "";
  let hoverKey = null;       // state code, or "region:<name>"
  let hoverTimer = null;
  let lastPointer = null;
  let down = null;           // pointer at mousedown, to tell a click from a drag
  let brushing = false;

  // ----- Grid lookups -----
  const cellAt = (x, y) => {
    if (!geo) return null;
    const col = Math.floor((x - geo.ox + TILE_GAP / 2) / geo.pitch);
    const row = Math.floor((y - geo.oy + TILE_GAP / 2) / geo.pitch);
    return model.byCell.get(`${row},${col}`) ?? null;
  };
  // Exact hit: inside a tile, not in the gap around it.
  const tileAt = (x, y) => {
    const d = cellAt(x, y);
    if (!d) return null;
    const tx = geo.ox + d.tileCol * geo.pitch;
    const ty = geo.oy + d.tileRow * geo.pitch;
    return x >= tx && x <= tx + geo.size && y >= ty && y <= ty + geo.size ? d : null;
  };
  const regionAt = (x, y) => {
    const d = cellAt(x, y);
    return d ? regionOf.get(d.code) ?? null : null;
  };

  // ----- Region mode -----
  function setRegionMode(on) {
    regionMode = on;
    regionBtn.classed("is-on", on).attr("aria-pressed", on);
    svg.classed("is-region-mode", on);
    cancelHover();
    drawRegions();
    showHint();
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && regionMode) setRegionMode(false);
  });

  // Click a region to add it; click a selected region again to remove it. Several can be
  // selected, and region mode stays on until the user turns it off.
  function pickRegion(r) {
    const cur = model.pickedCodes;
    const all = r.states.every((s) => cur.includes(s));
    actions.setRegion(all ? cur.filter((s) => !r.states.includes(s)) : [...new Set([...cur, ...r.states])], SOURCE);
  }

  // Fill = the region's cells (each tile plus half the gap around it); edge = its outline.
  function regionPaths(codes) {
    const set = new Set(codes);
    const inSet = (r, c) => {
      const d = model.byCell.get(`${r},${c}`);
      return !!d && set.has(d.code);
    };
    const h = TILE_GAP / 2;
    let fill = "";
    let edge = "";
    for (const d of model.rows) {
      if (!set.has(d.code)) continue;
      const x0 = geo.ox + d.tileCol * geo.pitch - h;
      const y0 = geo.oy + d.tileRow * geo.pitch - h;
      const x1 = x0 + geo.pitch;
      const y1 = y0 + geo.pitch;
      fill += `M${x0},${y0}H${x1}V${y1}H${x0}Z`;
      if (!inSet(d.tileRow - 1, d.tileCol)) edge += `M${x0},${y0}H${x1}`;
      if (!inSet(d.tileRow + 1, d.tileCol)) edge += `M${x0},${y1}H${x1}`;
      if (!inSet(d.tileRow, d.tileCol - 1)) edge += `M${x0},${y0}V${y1}`;
      if (!inSet(d.tileRow, d.tileCol + 1)) edge += `M${x1},${y0}V${y1}`;
    }
    return { fill, edge };
  }

  function drawRegions() {
    if (!model || !geo) return;
    const items = regionMode ? CENSUS_REGIONS.map((r) => ({ ...r, ...regionPaths(r.states) })) : [];
    const g = gRegions.selectAll("g.region").data(items, (d) => d.name).join((e) => {
      const s = e.append("g").attr("class", "region");
      s.append("path").attr("class", "region-fill");
      s.append("path").attr("class", "region-casing");
      s.append("path").attr("class", "region-edge");
      return s;
    });
    g.classed("is-picked", (d) => d.states.every((s) => model.pickedCodes.includes(s)))
      .classed("is-hover", (d) => hoverKey === `region:${d.name}`);
    g.select(".region-fill").attr("d", (d) => d.fill);
    g.select(".region-casing").attr("d", (d) => d.edge);
    g.select(".region-edge").attr("d", (d) => d.edge);
  }

  // ----- Hover (tiles, regions and list rows share it) -----
  function startHover(key, event, onShow) {
    lastPointer = event;
    if (key === hoverKey) return tip.move(event);
    cancelHover();
    hoverKey = key;
    styleHover();
    hoverTimer = setTimeout(() => onShow(), HOVER_DELAY);
  }
  function hoverState(code, event) {
    startHover(code, event, () => {
      const d = model.byCode.get(code);
      hover.set({ source: SOURCE, label: d.name, test: (b) => b.state === code });
      tip.show((div) => buildStateTip(div, d), lastPointer);
    });
  }
  function hoverRegion(r, event) {
    startHover(`region:${r.name}`, event, () => {
      const set = new Set(r.states);
      hover.set({ source: SOURCE, label: r.name, test: (b) => set.has(b.state) });
      tip.show((div) => buildRegionTip(div, r), lastPointer);
    });
  }
  function cancelHover() {
    clearTimeout(hoverTimer);
    hoverTimer = null;
    hoverKey = null;
    styleHover();
    tip.hide();
    hover.clear(SOURCE);
  }
  function styleHover() {
    // With "+ Neighbors" on, hovering a state spotlights it and its real neighbors at once
    // (everything else washes out); the tooltip still waits for HOVER_DELAY.
    const hovered = model && model.withNeighbors && !regionMode ? model.byCode.get(hoverKey) : null;
    const spot = hovered ? new Set([hovered.code, ...hovered.neighbors]) : null;
    gTiles.classed("has-spot", !!spot);
    gTiles.selectAll("g.tile").classed("is-spot", (d) => !!spot && spot.has(d.code));
    gTiles.selectAll("g.tile").classed("is-hover", (d) => d.code === hoverKey);
    listRows.selectAll(".rk-row").classed("is-hover", (d) => d.code === hoverKey);
    gRegions.classed("has-hover", !!hoverKey && hoverKey.startsWith("region:"));
    gRegions.selectAll("g.region").classed("is-hover", (d) => hoverKey === `region:${d.name}`);
  }

  function tipRow(div) {
    return (value, label) => {
      const r = div.append("div").attr("class", "tt-row");
      r.append("span").attr("class", "tt-value").text(value);
      r.append("span").attr("class", "tt-label").text(label);
    };
  }
  function buildStateTip(div, d) {
    const m = MEASURES[model.measure];
    const row = tipRow(div);
    div.append("div").attr("class", "tt-title").text(d.picked ? `${d.name} (selected)` : d.name);
    row(m.fmt(d.value), `${m.title.toLowerCase()} · ${ordinal(d.rank)} of ${model.rows.length}`);
    row(m.fmt(model.us), m.usLabel === "US" ? "US" : "average state");
    div.append("div").attr("class", "tt-section").text(model.periodLabel);
    row(fmtInt(d.n), d.n === 1 ? "breach" : "breaches");
    row(fmtPeople(d.people), "people affected");
    row(fmtPeople(d.population), `residents (${d.popYear})`);
  }
  function buildRegionTip(div, r) {
    const m = MEASURES[model.measure];
    const row = tipRow(div);
    const members = model.rows.filter((d) => r.states.includes(d.code));
    const t = { n: d3.sum(members, (d) => d.n), people: d3.sum(members, (d) => d.people), population: d3.sum(members, (d) => d.population) };
    div.append("div").attr("class", "tt-title").text(`${r.name} (${r.states.length} states)`);
    row(m.fmt(model.measure === "count" ? t.n : m.value(t)), m.title.toLowerCase());
    row(m.fmt(model.us), m.usLabel === "US" ? "US" : "average state");
    div.append("div").attr("class", "tt-section").text(model.periodLabel);
    row(fmtInt(t.n), "breaches");
    row(fmtPeople(t.people), "people affected");
  }

  // ----- Brush: drag a box = every state it touches; click = one state (or region) -----
  const brush = d3.brush().keyModifiers(false).filter((event) => !event.button);

  // Raw box -> whole cells, outward: every tile the box touches is included.
  function snapBox([[x0, y0], [x1, y1]]) {
    const clampC = (c) => Math.max(0, Math.min(maxCol, c));
    const clampR = (r) => Math.max(0, Math.min(maxRow, r));
    const c0 = clampC(Math.floor((x0 - geo.ox + 0.5) / geo.pitch));
    const c1 = Math.max(c0, clampC(Math.floor((x1 - geo.ox - 0.5) / geo.pitch)));
    const r0 = clampR(Math.floor((y0 - geo.oy + 0.5) / geo.pitch));
    const r1 = Math.max(r0, clampR(Math.floor((y1 - geo.oy - 0.5) / geo.pitch)));
    return {
      c0, c1, r0, r1,
      px: [[geo.ox + c0 * geo.pitch, geo.oy + r0 * geo.pitch],
           [geo.ox + c1 * geo.pitch + geo.size, geo.oy + r1 * geo.pitch + geo.size]],
    };
  }
  const inBox = (b) => (d) => d.tileCol >= b.c0 && d.tileCol <= b.c1 && d.tileRow >= b.r0 && d.tileRow <= b.r1;

  brush
    .on("start", (event) => {
      if (!event.sourceEvent) return;
      down = d3.pointer(event.sourceEvent, svg.node());
      brushing = true;
      cancelHover();
    })
    .on("brush", (event) => {
      if (!event.sourceEvent || !event.selection || !geo) return;
      const b = snapBox(event.selection);
      gTiles.selectAll("g.tile").classed("is-preview", inBox(b));
      const s = event.selection;
      if (Math.abs(b.px[0][0] - s[0][0]) > 0.5 || Math.abs(b.px[0][1] - s[0][1]) > 0.5 ||
          Math.abs(b.px[1][0] - s[1][0]) > 0.5 || Math.abs(b.px[1][1] - s[1][1]) > 0.5) {
        gBrush.call(brush.move, b.px);
      }
    })
    .on("end", (event) => {
      if (!event.sourceEvent || !model) return;     // ignore our own brush.move calls
      brushing = false;
      const [px, py] = d3.pointer(event.sourceEvent, svg.node());
      const isClick = down && Math.hypot(px - down[0], py - down[1]) < 3;
      const additive = isAdditive(event.sourceEvent);
      const sel = event.selection;
      down = null;
      gTiles.selectAll("g.tile").classed("is-preview", false);
      if (sel) gBrush.call(brush.move, null);         // the box never stays on screen
      if (isClick) {
        if (regionMode) {
          const r = regionAt(px, py);
          if (r) pickRegion(r);
        } else {
          const d = tileAt(px, py);
          if (d) actions.clickRegion(d.code, additive, SOURCE);
        }
        return;
      }
      if (!sel) return;
      const codes = model.rows.filter(inBox(snapBox(sel))).map((d) => d.code);
      if (!codes.length) return;
      actions.setRegion(additive ? [...new Set([...model.pickedCodes, ...codes])] : codes, SOURCE);
    });

  gBrush.on("pointermove.hover", (event) => {
    lastPointer = event;
    if (brushing || !model) return;
    const [x, y] = d3.pointer(event, svg.node());
    if (regionMode) {
      const r = regionAt(x, y);
      gBrush.select(".overlay").style("cursor", r ? "pointer" : null);
      return r ? hoverRegion(r, event) : cancelHover();
    }
    const d = tileAt(x, y);
    gBrush.select(".overlay").style("cursor", d ? "pointer" : null);
    return d ? hoverState(d.code, event) : cancelHover();
  });
  gBrush.on("pointerleave.hover", cancelHover);

  // ----- Draw the tile grid -----
  function drawMap() {
    if (!model) return;
    const width = Math.max(240, body.clientWidth);
    const size = Math.floor((width - 2 * PAD - TILE_GAP * maxCol) / (maxCol + 1));
    const pitch = size + TILE_GAP;
    const height = (maxRow + 1) * size + maxRow * TILE_GAP + 2 * PAD;
    const ox = Math.floor((width - ((maxCol + 1) * size + maxCol * TILE_GAP)) / 2);
    geo = { size, pitch, ox, oy: PAD, width, height };
    svg.attr("width", width).attr("height", height)
      .attr("aria-label", `Tile map of ${MEASURES[model.measure].title.toLowerCase()} by state`);

    const tiles = gTiles.selectAll("g.tile").data(model.rows, (d) => d.code).join((e) => {
      const g = e.append("g").attr("class", "tile");
      g.append("rect").attr("class", "tile-fill");
      g.append("rect").attr("class", "tile-casing");
      g.append("rect").attr("class", "tile-outline");
      g.append("text").attr("class", "tile-label");
      return g;
    });
    tiles.attr("transform", (d) => `translate(${ox + d.tileCol * pitch},${PAD + d.tileRow * pitch})`)
      .classed("is-picked", (d) => d.picked)
      .classed("is-neighbor", (d) => d.neighbor)
      .classed("is-zero", (d) => !(d.value > 0));
    tiles.select(".tile-fill").attr("width", size).attr("height", size).attr("rx", 3).attr("fill", (d) => d.color);
    // Selection outlines sit inside the tile so they never cover a neighbor. A dark line on
    // a white band (casing): the white shows on dark tiles, the dark line on light ones.
    tiles.selectAll(".tile-casing, .tile-outline").attr("x", 3).attr("y", 3)
      .attr("width", size - 6).attr("height", size - 6).attr("rx", 2);
    tiles.select(".tile-label").attr("x", size / 2).attr("y", size / 2).attr("dy", "0.35em")
      .attr("fill", (d) => (d3.lab(d.color).l < 58 ? "#fff" : COLORS.ink))
      .style("font-size", `${Math.max(9, Math.min(12, size * 0.33))}px`)
      .text((d) => d.code);

    brush.extent([[0, 0], [width, height]]);
    gBrush.call(brush);
    drawRegions();
    styleHover();
  }

  // ----- Legend: log gradient with the lowest and highest values and 1-2-5 ticks -----
  function drawLegend() {
    const m = MEASURES[model.measure];
    const c = model.color;
    legend.selectAll("*").remove();
    legend.append("span").attr("class", "lg-title").text(model.measureTitle);
    const row = legend.append("div").attr("class", "lg-scale");
    if (c.hasZero) {
      const z = row.append("span").attr("class", "lg-zero");
      z.append("span").attr("class", "lg-swatch lg-swatch-zero").style("background", ZERO);
      z.append("span").text("0");
    }
    if (!c.scale) return;
    const box = row.append("div").attr("class", "lg-gradbox");
    const stops = d3.range(0, 1.0001, 0.1).map((f) => `${rampC(f)} ${Math.round(f * 100)}%`);
    box.append("div").attr("class", "lg-grad").style("background", `linear-gradient(90deg, ${stops.join(", ")})`);
    const pos = (v) => (Math.log(v) - Math.log(c.lo)) / (Math.log(c.hi) - Math.log(c.lo));
    // Inner ticks: 1-2-5 steps, or 1-9 when the range is narrow; at least 15% apart and
    // away from the end labels.
    const pick = (mults) => {
      const out = [];
      for (let e = Math.floor(Math.log10(c.lo)); e <= Math.ceil(Math.log10(c.hi)); e++) {
        for (const k of mults) {
          const v = +(k * 10 ** e).toPrecision(3);
          const p = pos(v);
          if (p < 0.15 || p > 0.85) continue;
          if (out.length && p - pos(out.at(-1)) < 0.15) continue;
          out.push(v);
        }
      }
      return out;
    };
    let inner = pick([1, 2, 5]);
    if (inner.length < 2) inner = pick([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const fmtTick = (v) => (v >= 1000 ? d3.format("~s")(v) : d3.format("~g")(v));
    const ticks = [
      { v: c.lo, cls: "start", text: m.fmt(c.lo) },
      ...inner.map((v) => ({ v, cls: "mid", text: fmtTick(v) })),
      { v: c.hi, cls: "end", text: m.fmt(c.hi) },
    ];
    box.append("div").attr("class", "lg-ticks").selectAll("span").data(ticks).join("span")
      .attr("class", (d) => `lg-tick ${d.cls}`).style("left", (d) => `${pos(d.v) * 100}%`).text((d) => d.text);
    row.append("span").attr("class", "lg-note").text("log scale")
      .attr("title", "Each equal step in shade is about the same multiple (e.g. ×2), not the same difference.");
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
      r.on("pointerenter", (event, d) => hoverState(d.code, event))
        .on("pointermove", (event) => { lastPointer = event; tip.move(event); })
        .on("pointerleave", cancelHover)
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

    // Which state the list centers on:
    //   one state just added (click, Shift-click, filter bar) -> that state
    //   several added at once (drag-select, region pick)      -> the highest-ranked of them
    //   nothing added, focus still selected                    -> keep it
    //   focus removed                                          -> the highest-ranked selected
    //   nothing selected any more                              -> scroll back to the top
    const pickedNow = model.pickedCodes;
    const added = pickedNow.filter((c) => !prevPicked.has(c));
    const rankOf = (c) => model.byCode.get(c).rank;
    const highest = (codes) => (codes.length ? codes.reduce((a, b) => (rankOf(b) < rankOf(a) ? b : a)) : null);
    if (added.length === 1) focusCode = added[0];
    else if (added.length > 1) focusCode = highest(added);
    else if (!pickedNow.includes(focusCode)) focusCode = highest(pickedNow);
    prevPicked = new Set(pickedNow);

    // Scroll when the focus changes, or when it moves in the ranking (other filters, measure).
    const key = focusCode ? `${focusCode}${rankOf(focusCode)}|${model.measure}` : "";
    if (key && key !== lastFocusKey) {
      const node = listRows.selectAll("button.rk-row").filter((d) => d.code === focusCode).node();
      const box = list.node();
      const head = listHead.node().offsetHeight;   // the sticky header covers the top rows
      box.scrollTop = Math.max(0, node.offsetTop + node.offsetHeight / 2 - head - (box.clientHeight - head) / 2);
    } else if (!key && lastFocusKey) {
      list.node().scrollTop = 0;                    // everything deselected: back to the top
    }
    lastFocusKey = key;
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
      // Rank: 1 = highest; ties ordered by name.
      [...rows].sort((a, b) => d3.descending(a.value, b.value) || d3.ascending(a.name, b.name))
        .forEach((d, i) => { d.rank = i + 1; });

      const color = makeColor(rows.map((d) => d.value));
      for (const d of rows) d.color = color.color(d.value);

      const totals = {
        n: d3.sum(rows, (d) => d.n), people: d3.sum(rows, (d) => d.people), population: d3.sum(rows, (d) => d.population),
      };
      const period = state.filters.dateRange ? dateRangeLabel(state.filters.dateRange) : "all years";
      model = {
        measure, rows, color, us: m.us(totals, rows.length),
        byCode: new Map(rows.map((d) => [d.code, d])),
        byCell: new Map(rows.map((d) => [`${d.tileRow},${d.tileCol}`, d])),
        pickedCodes: [...state.filters.region.states],
        withNeighbors: state.filters.region.withNeighbors,
        periodLabel: state.filters.dateRange ? dateRangeLabel(state.filters.dateRange) : "All years",
        measureTitle: `${m.title}, ${period}`,
      };

      whatToggle.set(whatOf(measure));
      howToggle.set(howOf(measure));
      nbrBtn.classed("is-on", model.withNeighbors).attr("aria-pressed", model.withNeighbors);
      nbrNote.text(model.withNeighbors ? "Neighbors share a real border · touching tiles may not" : "");
      showHint();
      cancelHover();
      drawMap();
      drawLegend();
      drawList();
    },
  };
}
