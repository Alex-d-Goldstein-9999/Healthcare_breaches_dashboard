// B. Breaches over time: three charts on one time scale (years or quarters)
//
// Shows:  each chart in its own shaded box with its own year axis; columns line up.
//         1. Breaches reported per period; potential placeholders (500 or 501 people)
//            stacked on top in a lighter tint.
//         2. Size mix: share of each period's breaches in each size class, largest
//            (darkest) at the base. Toggle "Total people" to stack people affected instead.
//         3. Share of breaches listing display.shareType (own dropdown; not a filter):
//            selection (solid) vs. US (dashed). A "Per year | 3-yr rolling" toggle picks
//            raw shares or a 3-year rolling window (12 quarters in quarter view), applied to
//            both lines so they compare fairly. Until the user picks, it's rolling whenever
//            a region is picked (display.shareSmooth = "auto"). Points based on fewer than
//            10 breaches are hollow.
// Reads:  select(["dateRange"]) for charts 1-2 (the view ignores its own period filter);
//         chart 3 also ignores the breach-type filter (filtering to one type would make
//         every share 0% or 100%): select(["dateRange","breachTypes"]) for the selection,
//         plus "region" for the US line.
// Writes: filters.dateRange: drag across any chart (snaps outward, live, so every period the
//           brush touches is included; dragging always starts a new brush), click a period
//           to pick just it (click again to clear), Shift-click to extend;
//         display.timeUnit, display.sizeMode, display.shareType;
//         hover: the hovered period, for the other views.
// Hover:  inside a brushed range -> one tooltip with totals for the whole range, at once;
//         outside it -> that period's details after DELAY_OUTSIDE; with nothing selected ->
//         after DELAY_IDLE. The delay restarts whenever the pointer reaches a new period.
// Shows highlight: when another view hovers something, chart 1 shows that subset.
// Tasks:  U1T3, U2T1, U2T4, U3T2.

import { setupPanel, segmented, tooltip, fmtInt, fmtPct } from "./_panel.js";
import { COLORS, SIZE_CLASSES, BREACH_TYPES } from "../constants.js";
import { quarterInterval, snapRange, regionLabel, dateRangeLabel } from "../filters.js";

const d3 = window.d3;

const GAP = 2;              // surface gap between stacked segments
const BAR_MAX = 24;         // bar width cap
const MIN_N = 10;           // fewer breaches than this in a share point -> hollow marker
const DELAY_OUTSIDE = 500;  // ms before showing a period's details outside a selected range
const DELAY_IDLE = 250;     // ms before showing a period's details when nothing is selected
const CARD = COLORS.timelineCard;

// Vertical layout, in px. Each chart is a card: title row, plot, its own year axis.
const M = { left: 48, right: 14 };
const CARD_PAD = 4;
const TITLE = 30;
const AXIS = 22;
const CARD_GAP = 10;
const PLOT_H = [120, 84, 96];

const fmtPeople = (n) => d3.format(".3~s")(n).replace("G", "B");
const fmtAxisCount = (n) => (n >= 1e4 ? d3.format("~s")(n) : d3.format(",")(n));

// Size classes from the base of the stack to the top: 1M+, 100k–1M, 10k–100k, Under 10k.
const STACK = [...SIZE_CLASSES].reverse();
const classIndex = (people) => SIZE_CLASSES.findIndex((c) => people >= c.min && people < c.max);

// Path for a column segment, optionally with rounded top corners (4px data-end).
function segPath(x, yTop, w, h, r) {
  if (h <= 0 || w <= 0) return null;
  r = Math.min(r, w / 2, h);
  if (r <= 0) return `M${x},${yTop}h${w}v${h}h${-w}Z`;
  return `M${x},${yTop + h}V${yTop + r}A${r},${r} 0 0 1 ${x + r},${yTop}` +
         `H${x + w - r}A${r},${r} 0 0 1 ${x + w},${yTop + r}V${yTop + h}Z`;
}

// Stacks values bottom->top into segments with `gap` px between them; the top one is rounded.
function stackSegments(values, y, x, w, gap = GAP) {
  const out = [];
  let acc = 0;
  const lastNonZero = values.reduce((m, v, i) => (v > 0 ? i : m), -1);
  values.forEach((v, i) => {
    if (v <= 0) { acc += v; return; }
    const bottom = y(acc);
    const top = y(acc + v) + (i < lastNonZero ? gap : 0);
    out.push({ i, d: segPath(x, top, w, bottom - top, i === lastNonZero ? 4 : 0) });
    acc += v;
  });
  return out.filter((s) => s.d);
}

function emptyAgg() {
  return { n: 0, ph: 0, cls: [0, 0, 0, 0], people: [0, 0, 0, 0] };
}

function aggregate(rows, key) {
  const m = new Map();
  for (const d of rows) {
    const k = key ? key(d) : "all";
    if (!m.has(k)) m.set(k, emptyAgg());
    const a = m.get(k);
    const i = classIndex(d.people);
    a.n++;
    if (d.placeholder) a.ph++;
    a.cls[i]++;
    a.people[i] += d.people;
  }
  return m;
}

// Share of breaches listing `type`, pooled over a trailing window of `w` periods.
function shareSeries(rows, key, periods, type, w) {
  const n = new Map();
  const k = new Map();
  for (const d of rows) {
    const p = key(d);
    n.set(p, (n.get(p) ?? 0) + 1);
    if (d.breachTypes.includes(type)) k.set(p, (k.get(p) ?? 0) + 1);
  }
  return periods.map((p, i) => {
    let nn = 0;
    let kk = 0;
    for (let j = Math.max(0, i - w + 1); j <= i; j++) {
      nn += n.get(periods[j].key) ?? 0;
      kk += k.get(periods[j].key) ?? 0;
    }
    return { p, n: nn, k: kk, share: nn ? kk / nn : null };
  });
}

function pooledShare(rows, type) {
  const n = rows.length;
  const k = rows.filter((d) => d.breachTypes.includes(type)).length;
  return { n, k, share: n ? k / n : null };
}

export function create(el, { data, actions, hover }) {
  const SOURCE = "timeline";
  const body = setupPanel(el, "B. Breaches over time");
  const header = d3.select(el).select(".panel-header").classed("tl-header", true);
  const unitToggle = segmented(header.node(), [
    { value: "year", label: "Years" }, { value: "quarter", label: "Quarters" },
  ], (v) => actions.setDisplay("timeUnit", v, SOURCE), "Time unit");

  // ----- Periods -----
  const firstDate = d3.min(data.breaches, (d) => d.date);
  const lastDate = d3.max(data.breaches, (d) => d.date);
  const fmtDay = d3.utcFormat("%b %-d");
  const firstYear = firstDate.getUTCFullYear();
  const lastYear = lastDate.getUTCFullYear();
  const PERIODS = {
    year: d3.range(firstYear, lastYear + 1).map((y) => ({
      key: y, label: String(y), year: y,
      start: new Date(Date.UTC(y, 0, 1)), end: new Date(Date.UTC(y + 1, 0, 1)),
    })),
    quarter: quarterInterval.range(quarterInterval.floor(firstDate),
                                   quarterInterval.offset(quarterInterval.floor(lastDate), 1))
      .map((start) => {
        const y = start.getUTCFullYear();
        const q = Math.floor(start.getUTCMonth() / 3) + 1;
        return { key: `${y}-Q${q}`, label: `${y} Q${q}`, year: y, start, end: quarterInterval.offset(start, 1) };
      }),
  };
  for (const list of Object.values(PERIODS)) {
    list[0].partial = `starts ${fmtDay(firstDate)}`;
    list.at(-1).partial = `through ${fmtDay(lastDate)}`;
  }
  const keyOf = (unit) => (unit === "year" ? (d) => d.year : (d) => d.quarter);

  // ----- DOM: one SVG for the charts, HTML rows on top for titles, legends and controls -----
  const wrap = d3.select(body).append("div").attr("class", "tl-wrap");
  const svg = wrap.append("svg").attr("class", "tl-svg");
  const gRoot = svg.append("g");
  const gCards = gRoot.append("g").attr("class", "tl-cards");
  const gBands = gRoot.append("g").attr("class", "tl-bands");
  const gGrid = gRoot.append("g").attr("class", "tl-grid");
  const g1 = gRoot.append("g").attr("class", "tl-p1");
  const g1hi = gRoot.append("g").attr("class", "tl-p1-highlight");
  const g2 = gRoot.append("g").attr("class", "tl-p2");
  const g3 = gRoot.append("g").attr("class", "tl-p3");
  const gAxes = gRoot.append("g").attr("class", "tl-axis");
  const gBrush = gRoot.append("g").attr("class", "tl-brush");
  const defs = svg.append("defs");
  const clipId = "tl-clip-range";
  const clipRect = defs.append("clipPath").attr("id", clipId).append("rect");
  // Potential placeholders: 45° stripes of the breaches color over a light tint, so they read
  // as an uncertain part of the same bar.
  const hatch = defs.append("pattern").attr("id", "tl-hatch").attr("patternUnits", "userSpaceOnUse")
    .attr("width", 5).attr("height", 5).attr("patternTransform", "rotate(45)");
  hatch.append("rect").attr("width", 5).attr("height", 5).attr("fill", COLORS.countPlaceholder);
  hatch.append("rect").attr("width", 2).attr("height", 5).attr("fill", COLORS.count);

  const row1 = wrap.append("div").attr("class", "tl-row");
  row1.append("span").attr("class", "tl-title").text("Breaches reported");
  const legend1 = row1.append("span").attr("class", "tl-legend");

  const row2 = wrap.append("div").attr("class", "tl-row");
  const title2 = row2.append("span").attr("class", "tl-title");
  const legend2 = row2.append("span").attr("class", "tl-legend");
  const sizeToggle = segmented(row2.node(), [
    { value: "mix", label: "Size mix" }, { value: "total", label: "Total people" },
  ], (v) => actions.setDisplay("sizeMode", v, SOURCE), "Size chart mode");

  const row3 = wrap.append("div").attr("class", "tl-row");
  const title3 = row3.append("span").attr("class", "tl-title");
  title3.append("span").text("Share of breaches that are ");
  const typeSelect = title3.append("select").attr("aria-label", "Breach type for the share line")
    .on("change", (event) => actions.setDisplay("shareType", event.target.value, SOURCE));
  typeSelect.selectAll("option").data(BREACH_TYPES).join("option").attr("value", (d) => d).text((d) => d);
  const smoothToggle = segmented(row3.node(), [
    { value: "raw", label: "Per year" }, { value: "rolling", label: "3-yr rolling" },
  ], (v) => actions.setDisplay("shareSmooth", v, SOURCE), "Share line smoothing");
  const legend3 = row3.append("span").attr("class", "tl-legend");
  const rows = [row1, row2, row3];

  const foot = d3.select(body).append("p").attr("class", "tl-foot");
  const empty = wrap.append("div").attr("class", "tl-empty").text("No breaches match these filters.");

  // ----- State kept between events -----
  const tip = tooltip();
  const brush = d3.brushX();
  let layout = null;        // geometry from the last draw
  let model = null;         // aggregates from the last update
  let downX = null;         // pointer x at mousedown, to tell a click from a drag
  let brushing = false;
  let hoverKey = null;      // period key, or "range" when hovering inside the selection
  let hoverTimer = null;
  let lastPointer = null;   // last pointer event, to place a delayed tooltip

  function periodAt(px) {
    if (!layout) return null;
    const t = layout.x.invert(px);
    return model.periods.find((p) => t >= p.start && t < p.end) ?? null;
  }
  const inRange = (p) => !!model.range && p.start >= model.range[0] && p.end <= model.range[1];

  // Raw brush pixels -> whole periods, outward: every period the brush touches is included.
  function snapPixels(sel) {
    const range = snapRange(sel.map((v) => layout.x.invert(v)), model.unit);
    return { range, px: range.map((d) => Math.max(0, Math.min(layout.W, layout.x(d)))) };
  }

  // ----- Brush: drag = new range, click = one period, Shift-click = extend -----
  // The brush's own selection rect is invisible; these boxes show it, one per chart,
  // below each chart's title row, with gaps between charts.
  function drawSelection(sel) {
    const boxes = sel && layout && sel[1] - sel[0] > 0.5
      ? layout.cards.map((c, i) => ({ i, x: sel[0], w: sel[1] - sel[0], y: c.plotTop - 3, h: c.bottom - 3 - (c.plotTop - 3) }))
      : [];
    gBands.selectAll("rect.sel").data(boxes, (d) => d.i).join("rect").attr("class", "sel")
      .attr("x", (d) => d.x).attr("width", (d) => d.w).attr("y", (d) => d.y).attr("height", (d) => d.h).attr("rx", 4);
  }

  brush
    .on("start", (event) => {
      drawSelection(event.selection);
      if (!event.sourceEvent) return;
      downX = d3.pointer(event.sourceEvent, gRoot.node())[0];
      brushing = true;
      cancelHover();
    })
    .on("brush", (event) => {
      drawSelection(event.selection);
      if (!event.sourceEvent || !event.selection || !model) return;
      // Snap live so the selection always shows exactly what will be picked,
      // and fade the periods outside it as you drag.
      const { px, range } = snapPixels(event.selection);
      applyRangeStyle(range);
      if (Math.abs(px[0] - event.selection[0]) > 0.5 || Math.abs(px[1] - event.selection[1]) > 0.5) {
        gBrush.call(brush.move, px);
      }
    })
    .on("end", (event) => {
      drawSelection(event.selection);
      if (!event.sourceEvent || !model) return;     // ignore our own brush.move calls
      brushing = false;
      const px = d3.pointer(event.sourceEvent, gRoot.node())[0];
      const isClick = downX !== null && Math.abs(px - downX) < 3;
      downX = null;
      const current = model.range;
      if (isClick) {
        const p = periodAt(px);
        if (!p) return redrawBrush();
        if (event.sourceEvent.shiftKey && current) {
          actions.setDateRange([new Date(Math.min(current[0], p.start)), new Date(Math.max(current[1], p.end))], SOURCE);
        } else if (current && +current[0] === +p.start && +current[1] === +p.end) {
          actions.clearFilter("dateRange", SOURCE);
        } else {
          actions.setDateRange([p.start, p.end], SOURCE);
        }
        return;
      }
      if (!event.selection) return actions.clearFilter("dateRange", SOURCE);
      const { range } = snapPixels(event.selection);
      const full = +range[0] <= +model.periods[0].start && +range[1] >= +model.periods.at(-1).end;
      if (full) actions.clearFilter("dateRange", SOURCE);
      else actions.setDateRange(range, SOURCE);
    });

  // ----- Hover -----
  gBrush.on("pointermove.hover", (event) => {
    lastPointer = event;
    if (brushing || !model) return;
    const [px] = d3.pointer(event, gRoot.node());
    const p = periodAt(px);
    if (!p) return cancelHover();
    const key = inRange(p) ? "range" : p.key;
    if (key === hoverKey) return tip.move(event);

    cancelHover();
    hoverKey = key;
    if (key === "range") {
      // Inside the selection: totals for the whole range, right away.
      tip.show(buildRangeTip, event);
      return;
    }
    drawHoverBand(p);
    hoverTimer = setTimeout(() => {
      const k = keyOf(model.unit);
      hover.set({ source: SOURCE, label: p.label, test: (d) => k(d) === p.key });
      tip.show((div) => buildPeriodTip(div, p), lastPointer);
    }, model.range ? DELAY_OUTSIDE : DELAY_IDLE);
  });
  gBrush.on("pointerleave.hover", cancelHover);

  function cancelHover() {
    clearTimeout(hoverTimer);
    hoverTimer = null;
    hoverKey = null;
    gBands.selectAll("rect.hover").remove();
    tip.hide();
    hover.clear(SOURCE);
  }

  function redrawBrush() {
    if (!layout || !model) return;
    const r = model.range;
    gBrush.call(brush.move, r ? [layout.x(r[0]), layout.x(r[1])].map((v) => Math.max(0, Math.min(layout.W, v))) : null);
  }

  // Same shape as the selection boxes: one band per chart, below its title row.
  function drawHoverBand(p) {
    const { x, cards } = layout;
    gBands.selectAll("rect.hover").data(cards).join("rect").attr("class", "hover")
      .attr("x", x(p.start)).attr("width", Math.max(1, x(p.end) - x(p.start)))
      .attr("y", (c) => c.plotTop - 3).attr("height", (c) => c.bottom - 3 - (c.plotTop - 3));
  }

  // ----- Tooltips -----
  function tipRows(div) {
    return (value, label, key) => {
      const r = div.append("div").attr("class", "tt-row");
      if (key) r.append("span").attr("class", "tt-key").style("background", key.color)
        .classed("tt-key-line", !!key.line).classed("tt-key-dash", !!key.dash).classed("tt-key-hatch", !!key.hatch);
      r.append("span").attr("class", "tt-value").text(value);
      r.append("span").attr("class", "tt-label").text(label);
    };
  }

  function tipBody(div, a, sel, us, shareNote) {
    const row = tipRows(div);
    row(fmtInt(a.n), "breaches", { color: COLORS.count });
    if (a.ph) row(fmtInt(a.ph), "potential placeholders", { color: COLORS.countPlaceholder, hatch: true });
    div.append("div").attr("class", "tt-section").text(model.sizeMode === "mix" ? "Size mix" : "People affected");
    SIZE_CLASSES.forEach((c, i) => {
      const key = { color: COLORS.size[c.label] };
      if (model.sizeMode === "mix") {
        row(a.n ? fmtPct(a.cls[i] / a.n) : "–", c.label, key);
      } else {
        // e.g. "551k  people in 245 breaches under 10k", "9.3M  people in 3 breaches of 1M+"
        const n = a.cls[i];
        const size = c.label.startsWith("Under") ? c.label.toLowerCase() : `of ${c.label}`;
        row(fmtPeople(a.people[i]), `people in ${fmtInt(n)} ${n === 1 ? "breach" : "breaches"} ${size}`, key);
      }
    });
    div.append("div").attr("class", "tt-section").text(`${model.shareType} share${shareNote}`);
    const fmtShare = (s) => (s.n ? `${fmtPct(s.share)} of ${fmtInt(s.n)}` : "no breaches");
    if (model.regionOn) row(fmtShare(sel), model.selLabel, { color: COLORS.lineSelection, line: true });
    row(fmtShare(us), model.regionOn ? "US" : "All US",
      { color: model.regionOn ? COLORS.lineUS : COLORS.lineSelection, line: true, dash: model.regionOn });
  }

  function buildPeriodTip(div, p) {
    const s = model.share.get(p.key);
    div.append("div").attr("class", "tt-title").text(p.partial ? `${p.label} (partial: ${p.partial})` : p.label);
    tipBody(div, model.agg.get(p.key) ?? emptyAgg(), s.sel, s.us, model.window > 1 ? " (3-yr rolling)" : "");
  }

  function buildRangeTip(div) {
    const r = model.range;
    const inSel = model.select();                                   // every filter, incl. the range
    const a = aggregate(inSel).get("all") ?? emptyAgg();
    const sel = pooledShare(model.select(["breachTypes"]), model.shareType);
    const us = pooledShare(model.select(["breachTypes", "region"]), model.shareType);
    div.append("div").attr("class", "tt-title").text(`${dateRangeLabel(r)} (selected)`);
    tipBody(div, a, sel, us, ", whole range");
  }

  // ----- Draw -----
  function draw() {
    if (!model) return;
    const width = Math.max(320, body.clientWidth);
    const W = width - M.left - M.right;
    const { periods, agg, unit, range } = model;

    // Card geometry
    let t = 0;
    const cards = PLOT_H.map((h) => {
      const c = { top: t, plotTop: t + CARD_PAD + TITLE };
      c.plotBottom = c.plotTop + h;
      c.bottom = c.plotBottom + AXIS;
      t = c.bottom + CARD_GAP;
      return c;
    });
    const height = cards.at(-1).bottom;

    svg.attr("width", width).attr("height", height);
    gRoot.attr("transform", `translate(${M.left},0)`);
    rows.forEach((r, i) => r.style("top", `${cards[i].top + CARD_PAD}px`).style("left", `${M.left}px`).style("width", `${W}px`));
    wrap.style("height", `${height}px`);

    const x = d3.scaleUtc().domain([periods[0].start, periods.at(-1).end]).range([0, W]);
    layout = { x, W, top: 0, bottom: height, y1: null, cards };
    const band = (p) => [x(p.start), x(p.end)];
    const barW = (p) => {
      const [a, b] = band(p);
      return Math.max(1, Math.min(BAR_MAX, b - a - GAP));
    };
    const barX = (p) => {
      const [a, b] = band(p);
      return (a + b) / 2 - barW(p) / 2;
    };
    const isOut = (p) => !!range && (p.end <= range[0] || p.start >= range[1]);

    // Cards (shaded boxes)
    gCards.selectAll("rect").data(cards).join("rect")
      .attr("x", -M.left + 4).attr("width", W + M.left - 4 + 8)
      .attr("y", (c) => c.top).attr("height", (c) => c.bottom - c.top)
      .attr("rx", 6).attr("fill", CARD);

    // Scales
    const [c1, c2, c3] = cards;
    const y1 = d3.scaleLinear().domain([0, d3.max(periods, (p) => agg.get(p.key)?.n ?? 0) || 1]).nice(4)
      .range([c1.plotBottom, c1.plotTop]);
    layout.y1 = y1;
    const mix = model.sizeMode === "mix";
    const y2 = d3.scaleLinear()
      .domain([0, mix ? 1 : (d3.max(periods, (p) => d3.sum(agg.get(p.key)?.people ?? [0])) || 1)])
      .nice(mix ? 1 : 3).range([c2.plotBottom, c2.plotTop]);
    const y3 = d3.scaleLinear().domain([0, 1]).range([c3.plotBottom, c3.plotTop]);

    // Gridlines and y ticks (hairline, solid)
    const grids = [
      { y: y1, ticks: y1.ticks(4), fmt: fmtAxisCount },
      { y: y2, ticks: mix ? [0, 0.5, 1] : y2.ticks(3), fmt: mix ? d3.format(".0%") : (v) => (v ? fmtPeople(v) : "0") },
      { y: y3, ticks: [0, 0.5, 1], fmt: d3.format(".0%") },
    ];
    gGrid.selectAll("g.grid").data(grids).join("g").attr("class", "grid")
      .each(function (gr) {
        const g = d3.select(this);
        g.selectAll("line").data(gr.ticks.filter((v) => v > 0)).join("line")
          .attr("x1", 0).attr("x2", W).attr("y1", (v) => gr.y(v) + 0.5).attr("y2", (v) => gr.y(v) + 0.5);
        g.selectAll("text").data(gr.ticks).join("text")
          .attr("x", -6).attr("y", (v) => gr.y(v)).attr("dy", "0.32em").attr("text-anchor", "end")
          .text((v) => gr.fmt(v));
      });

    // Chart 1: breaches, potential placeholders on top
    g1.selectAll("g.period").data(periods, (p) => p.key).join("g").attr("class", "period")
      .classed("is-out", isOut)
      .each(function (p) {
        const a = agg.get(p.key) ?? emptyAgg();
        const segs = stackSegments([a.n - a.ph, a.ph], y1, barX(p), barW(p), 0);
        d3.select(this).selectAll("path").data(segs, (s) => s.i).join("path")
          .attr("d", (s) => s.d)
          .attr("fill", (s) => (s.i === 0 ? COLORS.count : "url(#tl-hatch)"));
      });

    // Chart 2: size mix (shares) or total people, largest class at the base
    g2.selectAll("g.period").data(periods, (p) => p.key).join("g").attr("class", "period")
      .classed("is-out", isOut)
      .each(function (p) {
        const a = agg.get(p.key) ?? emptyAgg();
        const vals = STACK.map((c) => {
          const i = SIZE_CLASSES.indexOf(c);
          return mix ? (a.n ? a.cls[i] / a.n : 0) : a.people[i];
        });
        const segs = stackSegments(vals, y2, barX(p), barW(p));
        d3.select(this).selectAll("path").data(segs, (s) => s.i).join("path")
          .attr("d", (s) => s.d)
          .attr("fill", (s) => COLORS.size[STACK[s.i].label]);
      });

    // Chart 3: share lines
    const cx = (p) => (x(p.start) + x(p.end)) / 2;
    const line = d3.line().defined((d) => d.share !== null).x((d) => cx(d.p)).y((d) => y3(d.share));
    const series = [];
    if (model.regionOn) series.push({ key: "us", pts: model.usPts, color: COLORS.lineUS, dash: "5 4", markers: false });
    series.push({ key: "sel", pts: model.regionOn ? model.selPts : model.usPts, color: COLORS.lineSelection, dash: null, markers: true });
    clipRect.attr("y", c3.plotTop - 6).attr("height", c3.plotBottom - c3.plotTop + 12);
    g3.selectAll("g.series").data(series, (s) => s.key).join("g").attr("class", "series")
      .each(function (s) {
        const g = d3.select(this);
        // Faded full line, then the in-range part at full strength.
        g.selectAll("path.faded").data([s]).join("path").attr("class", "faded")
          .attr("d", line(s.pts)).attr("stroke", s.color).attr("stroke-dasharray", s.dash);
        g.selectAll("path.main").data([s]).join("path").attr("class", "main")
          .attr("clip-path", `url(#${clipId})`)
          .attr("d", line(s.pts)).attr("stroke", s.color).attr("stroke-dasharray", s.dash);
        const pts = s.markers ? s.pts.filter((d) => d.share !== null && (unit === "year" || d.n < MIN_N)) : [];
        g.selectAll("circle").data(pts, (d) => d.p.key).join("circle")
          .attr("cx", (d) => cx(d.p)).attr("cy", (d) => y3(d.share)).attr("r", 4)
          .attr("fill", (d) => (d.n < MIN_N ? CARD : s.color))
          .attr("stroke", (d) => (d.n < MIN_N ? s.color : CARD))
          .attr("stroke-width", 2)
          .classed("is-out", (d) => isOut(d.p));
      });

    // A year axis under each chart: labels centered on each year's span, ticks at boundaries
    const years = PERIODS.year;
    const span = (p) => [Math.max(0, x(p.start)), Math.min(W, x(p.end))];
    const narrow = (p) => span(p)[1] - span(p)[0] < 34;
    const anchor = (p, i) => (!narrow(p) ? "middle" : i === 0 ? "end" : i === years.length - 1 ? "start" : "middle");
    const showEvery = W / years.length < 34 ? 2 : 1;
    gAxes.selectAll("g.axis").data(cards).join("g").attr("class", "axis")
      .attr("transform", (c) => `translate(0,${c.plotBottom})`)
      .each(function () {
        const g = d3.select(this);
        g.selectAll("line.base").data([null]).join("line").attr("class", "base").attr("x1", 0).attr("x2", W);
        g.selectAll("line.tick").data(years.slice(1)).join("line").attr("class", "tick")
          .attr("x1", (p) => x(p.start)).attr("x2", (p) => x(p.start)).attr("y1", 0).attr("y2", 4);
        g.selectAll("text").data(years).join("text")
          .attr("text-anchor", anchor)
          .attr("x", (p, i) => {
            const a = anchor(p, i);
            return a === "end" ? span(p)[1] : a === "start" ? span(p)[0] : d3.mean(span(p));
          })
          .attr("y", 15)
          .text((p, i) => ((i % showEvery === 0 || p.partial) ? `${p.label}${p.partial ? "*" : ""}` : ""))
          .classed("is-out", (p) => isOut(p));
      });

    applyRangeStyle(range);

    // One brush over all three charts
    brush.extent([[0, 0], [W, height]]);
    gBrush.call(brush);
    redrawBrush();
    drawHighlight();
  }

  // Fades everything outside `range` (null = nothing faded). Used after each draw and live
  // while brushing, so the charts always match the box you're dragging.
  function applyRangeStyle(range) {
    if (!layout) return;
    const { x, W } = layout;
    const out = (p) => !!range && (p.end <= range[0] || p.start >= range[1]);
    g1.selectAll("g.period").classed("is-out", out);
    g2.selectAll("g.period").classed("is-out", out);
    g3.selectAll("circle").classed("is-out", (d) => out(d.p));
    gAxes.selectAll("g.axis text").classed("is-out", out);
    clipRect.attr("x", range ? x(range[0]) : 0).attr("width", range ? x(range[1]) - x(range[0]) : W);
    g3.selectAll("path.faded").style("display", range ? null : "none");
  }

  // Another view is hovering something: fade chart 1 and draw that subset's counts.
  let lastHighlight = null;
  function drawHighlight() {
    const h = lastHighlight;
    const key = model ? keyOf(model.unit) : null;
    // Only dim when the hovered item has breaches in this view (e.g. hovering Texas while
    // Rhode Island is selected has nothing to show here).
    const counts = h && h.source !== SOURCE && model && layout
      ? d3.rollup(model.rows.filter(h.test), (v) => v.length, key) : new Map();
    const on = counts.size > 0;
    g1.classed("is-dimmed", on);
    if (!on) {
      g1hi.selectAll("*").remove();
      return;
    }
    const { x, y1 } = layout;
    const segs = model.periods.map((p) => {
      const a = x(p.start);
      const b = x(p.end);
      const w = Math.max(1, Math.min(BAR_MAX, b - a - GAP));
      const n = counts.get(p.key) ?? 0;
      return { key: p.key, d: n ? segPath((a + b) / 2 - w / 2, y1(n), w, y1(0) - y1(n), 4) : null };
    }).filter((s) => s.d);
    g1hi.selectAll("path").data(segs, (s) => s.key).join("path").attr("d", (s) => s.d).attr("fill", COLORS.count);
  }

  const ro = new ResizeObserver(() => draw());
  ro.observe(body);

  return {
    update({ state, select }) {
      const unit = state.display.timeUnit;
      const periods = PERIODS[unit];
      const key = keyOf(unit);
      const rowsIn = select(["dateRange"]);
      const regionOn = state.filters.region.states.length > 0;
      const smooth = state.display.shareSmooth === "auto"
        ? (regionOn ? "rolling" : "raw") : state.display.shareSmooth;
      const win = smooth === "rolling" ? (unit === "year" ? 3 : 12) : 1;
      const type = state.display.shareType;
      const usPts = shareSeries(select(["dateRange", "breachTypes", "region"]), key, periods, type, win);
      const selPts = regionOn ? shareSeries(select(["dateRange", "breachTypes"]), key, periods, type, win) : usPts;
      const share = new Map(periods.map((p, i) => [p.key, { sel: selPts[i], us: usPts[i] }]));
      model = {
        unit, periods, rows: rowsIn, select, agg: aggregate(rowsIn, key), range: state.filters.dateRange,
        sizeMode: state.display.sizeMode, shareType: type, regionOn, window: win, usPts, selPts, share,
        selLabel: regionOn ? regionLabel(state.filters.region, data) : "All US",
      };
      cancelHover();   // anything shown belonged to the previous state

      // Controls, titles, legends
      unitToggle.set(unit);
      sizeToggle.set(state.display.sizeMode);
      typeSelect.property("value", type);
      title2.text(state.display.sizeMode === "mix" ? "Size mix (share of breaches)" : "People affected");
      smoothToggle.set(smooth);
      row3.select(".seg button").text(unit === "year" ? "Per year" : "Per quarter");

      const showPh = rowsIn.some((d) => d.placeholder);
      legendItems(legend1, showPh ? [
        { label: "Breaches", color: COLORS.count },
        { label: "Potential placeholders", color: COLORS.countPlaceholder, hatch: true },
      ] : []);
      legendItems(legend2, SIZE_CLASSES.map((c) => ({ label: c.label, color: COLORS.size[c.label] })));
      legendItems(legend3, regionOn ? [
        { label: model.selLabel, color: COLORS.lineSelection, line: true },
        { label: "US", color: COLORS.lineUS, line: true, dash: true },
      ] : [{ label: "All US", color: COLORS.lineSelection, line: true }]);

      const notes = [`* Partial year: data starts ${fmtDay(firstDate)}, ${firstYear} and runs through ${fmtDay(lastDate)}, ${lastYear}.`];
      if (win > 1) notes.push(`Share lines pool each ${unit === "year" ? "year with the 2 before it" : "quarter with the 11 before it"}.`);
      notes.push(`Hollow points: fewer than ${MIN_N} breaches.`);
      if (state.filters.breachTypes.length) notes.push("The share chart ignores the Breach type filter.");
      foot.text(notes.join(" "));

      empty.style("display", rowsIn.length ? "none" : null);
      draw();
    },
    highlight(h) {
      lastHighlight = h;
      drawHighlight();
    },
  };
}

function legendItems(sel, items) {
  sel.selectAll("span.lg").data(items, (d) => d.label).join((enter) => {
    const s = enter.append("span").attr("class", "lg");
    s.append("span").attr("class", "lg-key");
    s.append("span").attr("class", "lg-label");
    return s;
  })
    .call((s) => s.select(".lg-key")
      .classed("lg-line", (d) => !!d.line).classed("lg-dash", (d) => !!d.dash).classed("lg-hatch", (d) => !!d.hatch)
      .style("--key", (d) => d.color))
    .call((s) => s.select(".lg-label").text((d) => d.label))
    .order();
}
