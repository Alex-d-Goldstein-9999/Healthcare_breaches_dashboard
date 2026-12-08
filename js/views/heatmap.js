// D. Storage locations by year (heatmap)
//
// Shows:  rows = the 8 storage locations, sorted by share over the years shown (live);
//         columns = years (always years, even in the timeline's quarter view);
//         cell color = share of that year's breaches listing the location (linear blue,
//         same ramp as the map); right margin = share over all the years shown.
//         A breach can list several locations, so a column can add up to more than 100%.
//         Its own "Per year | 3-yr rolling" toggle (top right) is the same setting as the
//         timeline's (display.shareSmooth), so flipping either changes both; rolling by
//         default once a region is picked. Columns still based on fewer than
//         MIN_N breaches are faded.
// Reads:  select(["locations"]) (ignores its own location filter, so every row stays);
//         the year filter narrows the columns to the selected years. Rolling pools whole
//         years, so it reads select(["locations","dateRange"]) to reach the 2 years before.
//         US comparison in tooltips: the same with "region" also ignored.
// Writes: filters.locations: click a row (label, cells or bar) to add that location, click
//         it again to remove it (no Shift needed, same as entity types in E);
//         hover: the hovered cell (location + year), for views that use it.
// Tasks:  U1T1.

import { fitHint, setupPanel, segmented, tooltip, fmtInt, fmtPct } from "./_panel.js";
import { COLORS, LOCATIONS } from "../constants.js";
import { regionLabel, dateRangeLabel } from "../filters.js";

const d3 = window.d3;

const MIN_N = 10;          // fewer breaches than this in a column -> faded
const HOVER_DELAY = 250;   // ms, same as the other views
const ROW_H = 22;
const LABEL_W = 132;
const MARGIN_W = 78;
const GAP = 8;
const EMPTY = "#eef0f3";   // a year with no breaches at all

const SHORT = {
  "Network Server": "Network server",
  "Email": "Email",
  "Paper/Films": "Paper/films",
  "Electronic Medical Record": "Medical record (EMR)",
  "Laptop": "Laptop",
  "Desktop Computer": "Desktop computer",
  "Other Portable Electronic Device": "Other portable device",
  "Other": "Other",
};

const ramp = d3.piecewise(d3.interpolateLab, COLORS.seq);
const rampC = (t) => ramp(0.06 + 0.94 * t);

// Per-year counts: n[year] breaches, k[year][location] breaches listing it.
function countByYear(rows) {
  const n = new Map();
  const k = new Map();
  for (const d of rows) {
    n.set(d.year, (n.get(d.year) ?? 0) + 1);
    if (!k.has(d.year)) k.set(d.year, new Map());
    const ky = k.get(d.year);
    for (const loc of d.locations) ky.set(loc, (ky.get(loc) ?? 0) + 1);
  }
  return { n, k };
}

// Pooled share for a location over years [y - win + 1, y].
function pooled(counts, y, loc, win) {
  let n = 0;
  let k = 0;
  for (let j = y - win + 1; j <= y; j++) {
    n += counts.n.get(j) ?? 0;
    k += counts.k.get(j)?.get(loc) ?? 0;
  }
  return { n, k, share: n ? k / n : null };
}

export function create(el, { data, actions, hover }) {
  const SOURCE = "heatmap";
  const body = setupPanel(el, "Storage locations");
  const header = d3.select(el).select(".panel-header").classed("hm-header", true);
  const note = header.append("span").attr("class", "panel-note");
  // Hint next to the title, like the other views: shown until a location is picked; the
  // region name (note) takes precedence.
  const hint = header.append("span").attr("class", "panel-note view-hint").text("Click a row to filter");
  const setHint = fitHint(hint.node());
  // Same setting as the timeline's share chart (display.shareSmooth): flip either, both change.
  const smoothToggle = segmented(header.node(), [
    { value: "raw", label: "Per year" }, { value: "rolling", label: "3-yr rolling" },
  ], (v) => actions.setDisplay("shareSmooth", v, SOURCE), "Per year or 3-year rolling");
  const root = d3.select(body).classed("hm-body", true);
  const svg = root.append("svg").attr("class", "hm-svg");
  const legend = root.append("div").attr("class", "tm-legend hm-legend");
  const foot = root.append("p").attr("class", "hm-foot");
  const empty = root.append("div").attr("class", "hm-empty").text("No breaches match these filters.");

  const firstYear = d3.min(data.breaches, (d) => d.year);
  const lastYear = d3.max(data.breaches, (d) => d.year);
  const tip = tooltip();

  let model = null;
  let layout = null;        // grid geometry from the last draw, for hover lookups
  let hoverKey = null;
  let hoverTimer = null;
  let lastPointer = null;

  // ----- Hover -----
  function startHover(key, event, onShow) {
    lastPointer = event;
    if (key === hoverKey) return tip.move(event);
    cancelHover();
    hoverKey = key;
    styleHover();
    hoverTimer = setTimeout(onShow, HOVER_DELAY);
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
    const [loc, y] = hoverKey ? hoverKey.split("|") : [null, null];
    svg.selectAll("g.hm-row").classed("is-hover", (r) => r.loc === loc);
    svg.selectAll("rect.hm-cell").classed("is-hover", (c) => y !== undefined && c.loc === loc && String(c.y) === y);
    svg.selectAll("text.hm-year").classed("is-hover", (d) => String(d) === y);
  }

  function onRowMove(event, r) {
    lastPointer = event;
    if (!model || !layout) return;
    const [x] = d3.pointer(event, svg.node());
    if (x >= layout.gridX && x < layout.gridX + layout.gridW) {
      const c = r.cells[Math.min(r.cells.length - 1, Math.floor((x - layout.gridX) / layout.colW))];
      startHover(`${c.loc}|${c.y}`, event, () => {
        hover.set({ source: SOURCE, label: `${c.loc} ${c.y}`, test: (d) => d.year === c.y && d.locations.includes(c.loc) });
        tip.show((div) => buildCellTip(div, c), lastPointer);
      });
    } else {
      startHover(r.loc, event, () => tip.show((div) => buildRowTip(div, r), lastPointer));
    }
  }

  function tipRow(div) {
    return (value, label) => {
      const r = div.append("div").attr("class", "tt-row");
      r.append("span").attr("class", "tt-value").text(value);
      r.append("span").attr("class", "tt-label").text(label);
    };
  }
  function buildCellTip(div, c) {
    const row = tipRow(div);
    const yearText = model.win > 1 ? `${c.y} (${c.y - model.win + 1}–${c.y} pooled)` : `${c.y}`;
    div.append("div").attr("class", "tt-title").text(`${c.loc} · ${yearText}`);
    if (!c.n) {
      row("–", "no breaches");
      return;
    }
    row(fmtPct(c.share), `of breaches listed it (${fmtInt(c.k)} of ${fmtInt(c.n)})`);
    if (model.regionOn && c.us.n) row(fmtPct(c.us.share), `US (${fmtInt(c.us.k)} of ${fmtInt(c.us.n)})`);
    if (c.faded) div.append("div").attr("class", "tt-section").text(`Fewer than ${MIN_N} breaches: read with care`);
  }
  function buildRowTip(div, r) {
    const row = tipRow(div);
    div.append("div").attr("class", "tt-title").text(r.loc);
    row(fmtPct(r.share), `of ${fmtInt(model.total)} breaches, ${model.periodLabel} (${fmtInt(r.k)})`);
    if (model.regionOn) row(fmtPct(r.usShare), "US, same years");
  }

  // ----- Draw -----
  function draw() {
    if (!model) return;
    const width = Math.max(300, body.clientWidth);
    const gridX = LABEL_W + GAP;
    const gridW = width - LABEL_W - MARGIN_W - 2 * GAP;
    const years = model.years;
    const colW = gridW / years.length;
    const axisY = model.locs.length * ROW_H;
    const height = axisY + 24;
    svg.attr("width", width).attr("height", height);
    layout = { gridX, gridW, colW };

    const marginX = gridX + gridW + GAP;
    const barMax = MARGIN_W - 34;
    const xBar = d3.scaleLinear().domain([0, d3.max(model.locs, (r) => r.share) || 1]).range([0, barMax]);

    const rows = svg.selectAll("g.hm-row").data(model.locs, (r) => r.loc).join((e) => {
      const g = e.append("g").attr("class", "hm-row");
      g.append("rect").attr("class", "hm-hit");
      g.append("text").attr("class", "hm-label");
      g.append("g").attr("class", "hm-cells");
      // Selection outline drawn over the cells: dark line on a white band, like the map.
      g.append("rect").attr("class", "hm-pick-casing");
      g.append("rect").attr("class", "hm-pick");
      g.append("rect").attr("class", "hm-bar");
      g.append("text").attr("class", "hm-bar-label");
      g.on("click", (event, r) => actions.clickValue("locations", r.loc, true, SOURCE));   // click = add/remove
      // The whole row band hovers as one: over the grid it picks the year under the pointer,
      // anywhere else (name, gaps, bar) it's the row as a whole.
      g.on("pointermove", onRowMove).on("pointerleave", cancelHover);
      return g;
    });
    rows.attr("transform", (r, i) => `translate(0,${i * ROW_H})`)
      .classed("is-picked", (r) => r.picked);
    rows.select(".hm-hit").attr("width", width).attr("height", ROW_H);
    rows.selectAll(".hm-pick-casing, .hm-pick").attr("x", gridX - 2).attr("y", 1).attr("width", gridW + 4).attr("height", ROW_H - 2).attr("rx", 3);
    rows.select(".hm-label").attr("x", LABEL_W).attr("y", ROW_H / 2).attr("dy", "0.35em").attr("text-anchor", "end")
      .text((r) => SHORT[r.loc] ?? r.loc);
    rows.select(".hm-bar").attr("x", marginX).attr("y", ROW_H / 2 - 4).attr("height", 8).attr("rx", 2)
      .attr("width", (r) => Math.max(r.share > 0 ? 1 : 0, xBar(r.share)));
    rows.select(".hm-bar-label").attr("x", (r) => marginX + xBar(r.share) + 4).attr("y", ROW_H / 2).attr("dy", "0.35em")
      .text((r) => fmtPct(r.share));

    rows.select(".hm-cells").selectAll("rect.hm-cell").data((r) => r.cells, (c) => c.y).join("rect").attr("class", "hm-cell")
      .attr("x", (c, i) => gridX + i * colW + 0.75)
      .attr("y", 1)
      .attr("width", Math.max(1, colW - 1.5))
      .attr("height", ROW_H - 2)
      .attr("rx", Math.min(2, colW / 4))
      .attr("fill", (c) => (c.n ? model.color(c.share) : EMPTY))
      .classed("is-faded", (c) => c.faded);

    // Year labels under the grid, thinned to fit; counted back from the latest year so the
    // most recent one is always labeled.
    // A tick under every column (one column = one year); labeled years get a longer tick.
    const every = Math.max(1, Math.ceil(32 / colW));
    const labeled = (i) => (years.length - 1 - i) % every === 0;
    svg.selectAll("line.hm-tick").data(years, (y) => y).join("line").attr("class", "hm-tick")
      .attr("x1", (y, i) => gridX + (i + 0.5) * colW).attr("x2", (y, i) => gridX + (i + 0.5) * colW)
      .attr("y1", axisY + 2).attr("y2", (y, i) => axisY + (labeled(i) ? 7 : 5));
    svg.selectAll("text.hm-year").data(years, (y) => y).join("text").attr("class", "hm-year")
      .attr("x", (y, i) => gridX + (i + 0.5) * colW).attr("y", axisY + 18).attr("text-anchor", "middle")
      .classed("is-faded", (y) => model.fadedYears.has(y))
      .text((y, i) => (labeled(i) ? `${y}` : ""));
    styleHover();
  }

  function drawLegend() {
    legend.selectAll("*").remove();
    legend.append("span").attr("class", "lg-title").text(model.legendTitle);
    const row = legend.append("div").attr("class", "lg-scale");
    const box = row.append("div").attr("class", "lg-gradbox");
    const stops = d3.range(0, 1.0001, 0.1).map((f) => `${rampC(f)} ${Math.round(f * 100)}%`);
    box.append("div").attr("class", "lg-grad").style("background", `linear-gradient(90deg, ${stops.join(", ")})`);
    const max = model.color.domain()[1];
    const step = max > 0.6 ? 0.25 : max > 0.3 ? 0.1 : 0.05;
    const ticks = d3.range(0, max + 1e-9, step).filter((v) => v / max <= 0.9).concat([max]);
    box.append("div").attr("class", "lg-ticks").selectAll("span").data(ticks).join("span")
      .attr("class", (v, i) => `lg-tick ${i === 0 ? "start" : i === ticks.length - 1 ? "end" : "mid"}`)
      .style("left", (v) => `${(v / max) * 100}%`).text((v) => fmtPct(v));
    if (model.anyFaded) {
      const f = row.append("span").attr("class", "lg-key-item");
      f.append("span").attr("class", "lg-swatch hm-faded-swatch");
      f.append("span").text(`fewer than ${MIN_N} breaches`);
    }
  }

  const ro = new ResizeObserver(() => draw());
  ro.observe(body);

  return {
    update({ state, select }) {
      cancelHover();
      const regionOn = state.filters.region.states.length > 0;
      const smooth = state.display.shareSmooth === "auto" ? (regionOn ? "rolling" : "raw") : state.display.shareSmooth;
      const win = smooth === "rolling" ? 3 : 1;
      const range = state.filters.dateRange;

      // Years shown: the ones the year filter touches (all years when there's no filter).
      const years = d3.range(firstYear, lastYear + 1).filter((y) => !range
        || (Date.UTC(y, 0, 1) < +range[1] && Date.UTC(y + 1, 0, 1) > +range[0]));

      // Cells: per year, or pooled with the 2 years before (whole years) when rolling.
      const cellRows = win > 1 ? select(["locations", "dateRange"]) : select(["locations"]);
      const cellRowsUS = win > 1 ? select(["locations", "dateRange", "region"]) : select(["locations", "region"]);
      const counts = countByYear(cellRows);
      const countsUS = countByYear(cellRowsUS);

      // Margin bars and row order: share over the years shown (no pooling).
      const shown = select(["locations"]);
      const shownUS = regionOn ? select(["locations", "region"]) : shown;
      const total = shown.length;
      const kTotal = d3.rollup(shown.flatMap((d) => d.locations), (v) => v.length, (l) => l);
      const kTotalUS = d3.rollup(shownUS.flatMap((d) => d.locations), (v) => v.length, (l) => l);
      const picked = new Set(state.filters.locations);

      const locs = LOCATIONS.map((loc, order) => {
        const k = kTotal.get(loc) ?? 0;
        const cells = years.map((y) => {
          const p = pooled(counts, y, loc, win);
          return { loc, y, ...p, us: pooled(countsUS, y, loc, win), faded: p.n > 0 && p.n < MIN_N };
        });
        return {
          loc, order, k, share: total ? k / total : 0,
          usShare: shownUS.length ? (kTotalUS.get(loc) ?? 0) / shownUS.length : 0,
          picked: picked.has(loc), cells,
        };
      }).sort((a, b) => d3.descending(a.share, b.share) || d3.ascending(a.order, b.order));

      // Color domain: 0 to the largest share among columns that aren't faded (a 100% cell
      // from one breach shouldn't wash out the rest), or among all if every column is thin.
      const all = locs.flatMap((r) => r.cells).filter((c) => c.n);
      const solid = all.filter((c) => !c.faded);
      const max = d3.max(solid.length ? solid : all, (c) => c.share) || 1;
      const color = d3.scaleSequential(rampC).domain([0, max]).clamp(true);

      const fadedYears = new Set(locs[0]?.cells.filter((c) => c.faded).map((c) => c.y) ?? []);
      const periodLabel = range ? dateRangeLabel(range) : "all years";
      model = {
        years, locs, color, win, regionOn, total, periodLabel, fadedYears,
        anyFaded: fadedYears.size > 0,
        legendTitle: "Share of each year's breaches listing the location",
      };

      note.text(regionOn ? regionLabel(state.filters.region, data) : "").style("display", regionOn ? null : "none");
      setHint(!regionOn && !state.filters.locations.length, ["Click a row to filter", "Click to filter"]);
      smoothToggle.set(smooth);
      const notes = ["A breach can list several locations, so a year can add up to more than 100%."];
      if (win > 1) notes.push("3-yr rolling: each year is pooled with the 2 before it.");
      foot.text(notes.join(" "));
      empty.style("display", total ? "none" : null);
      draw();
      drawLegend();
    },
  };
}
