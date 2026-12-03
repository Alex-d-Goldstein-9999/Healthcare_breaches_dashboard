// E. Breach size: Distribution and Concentration tabs
//
// Distribution: one dot per breach on a log axis of people affected. Each entity type has
//   two lanes, vendor involved (orange) and no vendor (blue); Business Associates only have
//   the vendor lane (they count as vendor-involved by definition). Crowded lanes are
//   jittered and translucent, sparse ones laid out as a beeswarm. Hollow ring = potential
//   placeholder (500 or 501 people). Dark tick = the lane's median (lanes with 3+ breaches).
//   - Zoom: all lanes share one axis and zoom together (trackpad pinch or Ctrl + wheel;
//     sideways swipe pans; − / + / Reset buttons). Up/down scrolling still scrolls the page.
//   - Hover picks the nearest breach within a few px (no need to land exactly on a dot).
//   - Click a breach to mark it (state.selectedBreach; its card will live in G); click it
//     again, or empty space, to unmark.
//   - Drag across the lanes to set the size filter; it snaps outward to round numbers
//     (500, 1k, 2k, 5k, 10k…) so every dot the brush touches is included.
// Concentration: share of all people affected held by the largest breaches (x = top % of
//   breaches on a log scale, largest first); selection solid, US dashed when a region is
//   picked; callouts at the largest breach, 1% and 10%.
// Reads:  select(["size"]) (ignores its own size filter: dots outside it are faded);
//         US line: select(["size","region"]); state.display.sizeTab; state.selectedBreach.
// Writes: filters.size; display.sizeTab; selectedBreach; hover (the hovered breach).
// Tasks:  U1T4, U2T2, U2T3.

import { setupPanel, segmented, tooltip, fmtInt, fmtPct } from "./_panel.js";
import { COLORS, ENTITY_TYPES } from "../constants.js";
import { regionLabel } from "../filters.js";

const d3 = window.d3;

const SIZE_MIN = 500;          // HHS lists breaches of 500+ people
const SIZE_MAX = 2e8;          // just above the largest (Change Healthcare, 192.7M)
const NICE = [500];
for (let e = 3; e <= 8; e++) for (const m of [1, 2, 5]) if (m * 10 ** e <= SIZE_MAX) NICE.push(m * 10 ** e);
const HOVER_DELAY = 250;
const PICK_RADIUS = 9;         // px: hover/click picks the nearest dot within this distance
const LANE_H = 26;
const TYPE_GAP = 10;
const M = { left: 198, right: 14 };
const SPARSE = 90;             // lanes with this many dots or fewer are laid out as a beeswarm

const SHORT = {
  "Healthcare Provider": "Provider",
  "Health Plan": "Health plan",
  "Business Associate": "Business associate",
  "Healthcare Clearinghouse": "Clearinghouse",
};
const fmtPeople = (n) => d3.format(".3~s")(n).replace("G", "B");
const fmtDate = d3.utcFormat("%b %-d, %Y");
// Stable pseudo-random jitter per breach id, so dots don't jump between redraws.
const rand = (id, salt) => {
  const v = Math.sin(id * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

// Lanes in order: each type's vendor lane, then its no-vendor lane (BAs: vendor only).
const LANES = ENTITY_TYPES.flatMap((type) => (type === "Business Associate"
  ? [{ type, vendor: true }]
  : [{ type, vendor: true }, { type, vendor: false }]))
  .map((l, i, all) => ({ ...l, key: `${l.type}|${l.vendor}`, first: i === 0 || all[i - 1].type !== l.type }));

export function create(el, { data, actions, hover }) {
  const SOURCE = "sizePanel";
  const body = setupPanel(el, "E. Breach size");
  const header = d3.select(el).select(".panel-header").classed("sz-header", true);
  const zoomBtns = header.append("div").attr("class", "sz-zoom");
  zoomBtns.append("button").attr("type", "button").attr("class", "tm-btn").attr("aria-label", "Zoom out").text("−")
    .on("click", () => svg.transition().duration(200).call(zoom.scaleBy, 1 / 2));
  zoomBtns.append("button").attr("type", "button").attr("class", "tm-btn").attr("aria-label", "Zoom in").text("+")
    .on("click", () => svg.transition().duration(200).call(zoom.scaleBy, 2));
  const resetBtn = zoomBtns.append("button").attr("type", "button").attr("class", "tm-btn").text("Reset")
    .on("click", () => svg.transition().duration(200).call(zoom.transform, d3.zoomIdentity));
  const tabs = segmented(header.node(), [
    { value: "distribution", label: "Distribution" }, { value: "concentration", label: "Concentration" },
  ], (v) => actions.setDisplay("sizeTab", v, SOURCE), "Size view");

  // ----- Distribution DOM -----
  const dist = d3.select(body).append("div").attr("class", "sz-dist");
  const svg = dist.append("svg").attr("class", "sz-svg");
  const clipId = "sz-clip";
  const clipRect = svg.append("defs").append("clipPath").attr("id", clipId).append("rect");
  const gLanes = svg.append("g");
  const gGrid = svg.append("g").attr("class", "sz-grid");
  const gDots = svg.append("g").attr("clip-path", `url(#${clipId})`);
  const gMed = svg.append("g").attr("clip-path", `url(#${clipId})`);
  const gMarks = svg.append("g").attr("clip-path", `url(#${clipId})`);
  const gAxis = svg.append("g").attr("class", "sz-axis");
  const gBrush = svg.append("g").attr("class", "sz-brush");
  const legend = dist.append("div").attr("class", "sz-legend");
  [["sz-k-vendor", "vendor involved"], ["sz-k-direct", "no vendor"], ["sz-k-ph", "potential placeholder"], ["sz-k-med", "median"]]
    .forEach(([cls, text]) => {
      const s = legend.append("span").attr("class", "sz-lg");
      s.append("span").attr("class", `sz-k ${cls}`);
      s.append("span").text(text);
    });

  // ----- Concentration DOM -----
  const conc = d3.select(body).append("div").attr("class", "sz-conc");
  const cTitle = conc.append("div").attr("class", "sz-ctitle");
  const cSvg = conc.append("svg").attr("class", "sz-csvg");
  const cLegend = conc.append("div").attr("class", "sz-legend");
  const cFoot = conc.append("p").attr("class", "sz-foot");
  const empty = d3.select(body).append("div").attr("class", "sz-empty").text("No breaches match these filters.");

  const tip = tooltip();
  let model = null;
  let geo = null;               // distribution geometry from the last draw
  let transform = d3.zoomIdentity;
  let points = [];              // [{ d, lane, x, y, r }] on screen, for picking
  let quad = null;
  let hoverId = null;
  let hoverTimer = null;
  let lastPointer = null;
  let down = null;
  let brushing = false;
  let tableHover = null;        // breach ids hovered in the detail table (G), when it exists

  // ----- Scales -----
  const xBase = d3.scaleLinear().domain([Math.log10(SIZE_MIN), Math.log10(SIZE_MAX)]);
  // xBase maps log10(people) to svg x (range set in drawDist); the zoom transform works in the
  // same svg coordinates, so rescaleX gives the zoomed scale directly.
  const X = (v) => transform.rescaleX(xBase)(Math.log10(Math.max(v, SIZE_MIN)));
  const invX = (px) => 10 ** transform.rescaleX(xBase).invert(px);

  // ----- Zoom: pinch / Ctrl+wheel only; sideways swipe pans; no drag (drag = size brush) -----
  const zoom = d3.zoom()
    .scaleExtent([1, 64])
    .filter((event) => event.type === "wheel" && event.ctrlKey)
    // Trackpad pinches send many small deltas; a mouse wheel sends ~100 per notch. Scale
    // each so a pinch feels smooth and one wheel notch is about ×1.4.
    .wheelDelta((event) => -event.deltaY * (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002)
      * (Math.abs(event.deltaY) < 40 ? 10 : 2.5))
    .on("zoom", (event) => {
      transform = event.transform;
      resetBtn.attr("disabled", transform.k > 1.001 ? null : true);
      cancelHover();
      drawDots();
    });
  svg.call(zoom).on("dblclick.zoom", null);
  svg.on("wheel.pan", (event) => {
    if (event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;   // let the page scroll
    event.preventDefault();
    svg.call(zoom.translateBy, -event.deltaX / transform.k, 0);
  });

  // ----- Size brush (outward snapping to round numbers) -----
  const brush = d3.brushX();
  const snapDown = (v) => NICE.filter((n) => n <= v * 1.0001).at(-1) ?? SIZE_MIN;
  const snapUp = (v) => NICE.find((n) => n >= v * 0.9999) ?? SIZE_MAX;
  function snap([p0, p1]) {
    let lo = snapDown(invX(p0));
    let hi = snapUp(invX(p1));
    if (hi <= lo) hi = NICE[Math.min(NICE.indexOf(lo) + 1, NICE.length - 1)];
    return [lo, hi];
  }
  const toFilter = ([lo, hi]) => {
    const min = lo <= SIZE_MIN ? 0 : lo;
    const max = hi >= SIZE_MAX ? Infinity : hi;
    return min === 0 && max === Infinity ? null : [min, max];
  };
  brush
    .on("start", (event) => {
      if (!event.sourceEvent) return;
      down = d3.pointer(event.sourceEvent, svg.node());
      brushing = true;
      cancelHover();
    })
    .on("brush", (event) => {
      if (!event.sourceEvent || !event.selection || !geo) return;
      const [lo, hi] = snap(event.selection);
      const px = [X(lo), X(hi)].map((v) => Math.max(M.left, Math.min(M.left + geo.PW, v)));
      fadeOutside([lo, hi]);
      if (Math.abs(px[0] - event.selection[0]) > 0.5 || Math.abs(px[1] - event.selection[1]) > 0.5) gBrush.call(brush.move, px);
    })
    .on("end", (event) => {
      if (!event.sourceEvent || !model) return;
      brushing = false;
      const [px, py] = d3.pointer(event.sourceEvent, svg.node());
      const isClick = down && Math.hypot(px - down[0], py - down[1]) < 3;
      down = null;
      if (isClick) {
        const p = pick(px, py);
        actions.selectBreach(p && p.d.id !== model.selectedBreach ? p.d.id : null, SOURCE);
        return;
      }
      actions.setSize(event.selection ? toFilter(snap(event.selection)) : null, SOURCE);
    });

  function redrawBrush() {
    if (!geo || !model) return;
    const s = model.size;
    const px = s ? [X(Math.max(s[0], SIZE_MIN)), X(Math.min(s[1], SIZE_MAX))].map((v) => Math.max(M.left, Math.min(M.left + geo.PW, v))) : null;
    gBrush.call(brush.move, px && px[1] - px[0] > 0.5 ? px : null);
  }

  // ----- Picking and hover -----
  function pick(x, y) {
    if (!quad) return null;
    return quad.find(x, y, PICK_RADIUS) ?? null;
  }
  gBrush.on("pointermove.hover", (event) => {
    lastPointer = event;
    if (brushing || !model) return;
    const [x, y] = d3.pointer(event, svg.node());
    const p = pick(x, y);
    gBrush.select(".overlay").style("cursor", p ? "pointer" : null);
    if (!p) return cancelHover();
    if (p.d.id === hoverId) return tip.move(event);
    cancelHover();
    hoverId = p.d.id;
    drawMarks();
    hoverTimer = setTimeout(() => {
      hover.set({ source: SOURCE, label: p.d.name, test: (b) => b.id === p.d.id });
      tip.show((div) => buildDotTip(div, p.d), lastPointer);
    }, HOVER_DELAY);
  });
  gBrush.on("pointerleave.hover", cancelHover);
  function cancelHover() {
    clearTimeout(hoverTimer);
    hoverTimer = null;
    if (hoverId !== null) {
      hoverId = null;
      drawMarks();
    }
    tip.hide();
    hover.clear(SOURCE);
  }

  function tipRow(div) {
    return (value, label) => {
      const r = div.append("div").attr("class", "tt-row");
      r.append("span").attr("class", "tt-value").text(value);
      r.append("span").attr("class", "tt-label").text(label);
    };
  }
  function buildDotTip(div, d) {
    const row = tipRow(div);
    div.append("div").attr("class", "tt-title").text(d.name);
    row(fmtInt(d.people), d.placeholder ? "people affected (potential placeholder)" : "people affected");
    row(d.state ?? "–", `${d.entityType} · ${fmtDate(d.date)}`);
    row(d.vendor ? "Vendor" : "No vendor", d.breachTypes.join(", "));
    row("Where", d.locations.join(", "));
    if (d.id === model.selectedBreach) div.append("div").attr("class", "tt-section").text("Selected · click again to unmark");
  }

  // ----- Distribution: layout -----
  function layoutLanes() {
    let y = 4;
    return LANES.map((l) => {
      if (l.first && y > 4) y += TYPE_GAP;
      const lane = { ...l, y };
      y += LANE_H;
      return lane;
    });
  }

  function drawDist() {
    if (!model) return;
    const width = Math.max(320, body.clientWidth);
    const PW = width - M.left - M.right;
    const lanes = layoutLanes();
    const plotBottom = lanes.at(-1).y + LANE_H;
    const height = plotBottom + 34;
    xBase.range([M.left, M.left + PW]);
    geo = { width, PW, lanes, plotBottom };
    svg.attr("width", width).attr("height", height);
    clipRect.attr("x", M.left - 1).attr("y", 0).attr("width", PW + 2).attr("height", plotBottom + 2);
    zoom.extent([[M.left, 0], [M.left + PW, plotBottom]]).translateExtent([[M.left, 0], [M.left + PW, plotBottom]]);

    const g = gLanes.selectAll("g.sz-lane").data(lanes, (l) => l.key).join((e) => {
      const s = e.append("g").attr("class", "sz-lane");
      s.append("rect").attr("class", "sz-lane-bg");
      s.append("text").attr("class", "sz-type");
      s.append("text").attr("class", "sz-sub");
      return s;
    });
    g.select(".sz-lane-bg").attr("x", M.left).attr("y", (l) => l.y + 1).attr("width", PW).attr("height", LANE_H - 2).attr("rx", 3);
    g.select(".sz-type").attr("x", 0)
      .attr("y", (l) => l.y + (l.type === "Business Associate" ? LANE_H / 2 : LANE_H)).attr("dy", "0.35em")
      .text((l) => (l.first ? SHORT[l.type] : ""));
    g.select(".sz-sub").attr("x", M.left - 6).attr("y", (l) => l.y + LANE_H / 2).attr("dy", "0.35em")
      .text((l) => `${l.vendor ? "vendor" : "no vendor"} ${fmtInt(model.byLane.get(l.key)?.length ?? 0)}`);

    brush.extent([[M.left, 0], [M.left + PW, plotBottom]]);
    gBrush.call(brush);
    drawDots();
  }

  function drawDots() {
    if (!geo) return;
    const { lanes, PW, plotBottom } = geo;
    points = [];
    for (const lane of lanes) {
      const rows = model.byLane.get(lane.key) ?? [];
      const n = rows.length;
      const r = n > 2000 ? 1.8 : n > SPARSE ? 2.2 : 3;
      const base = n > SPARSE ? Math.min(0.85, Math.max(0.16, 9 / Math.sqrt(n))) : 0.9;
      if (n <= SPARSE) {
        // Beeswarm: settle dots so none overlap, kept inside the lane.
        const nodes = rows.map((d) => ({ d, x: X(d.people), y: lane.y + LANE_H / 2 }));
        const sim = d3.forceSimulation(nodes)
          .force("x", d3.forceX((nd) => X(nd.d.people)).strength(1))
          .force("y", d3.forceY(lane.y + LANE_H / 2).strength(0.1))
          .force("c", d3.forceCollide(r + 0.5)).stop();
        for (let i = 0; i < 120; i++) sim.tick();
        for (const nd of nodes) {
          points.push({ d: nd.d, lane, r, base, x: X(nd.d.people), y: Math.max(lane.y + r + 2, Math.min(lane.y + LANE_H - r - 2, nd.y)) });
        }
      } else {
        for (const d of rows) {
          points.push({ d, lane, r, base, x: X(d.people), y: lane.y + 3 + r + rand(d.id, 1) * (LANE_H - 6 - 2 * r) });
        }
      }
    }
    const inView = points.filter((p) => p.x >= M.left - 3 && p.x <= M.left + PW + 3);
    quad = d3.quadtree().x((p) => p.x).y((p) => p.y).addAll(inView);

    gDots.selectAll("circle").data(points, (p) => p.d.id).join("circle")
      .attr("cx", (p) => p.x).attr("cy", (p) => p.y).attr("r", (p) => p.r)
      .attr("fill", (p) => (p.d.placeholder ? "none" : p.lane.vendor ? COLORS.vendor : COLORS.direct))
      .attr("stroke", (p) => (p.d.placeholder ? (p.lane.vendor ? COLORS.vendor : COLORS.direct) : "none"))
      .attr("stroke-width", 1.2);
    fadeOutside(model.size);

    // Medians
    const meds = lanes.map((lane) => {
      const rows = model.byLane.get(lane.key) ?? [];
      // A median of 1–2 dots would just sit on top of them, so it starts at 3.
      return { lane, v: rows.length >= 3 ? d3.median(rows, (d) => d.people) : null };
    }).filter((m) => m.v !== null);
    gMed.selectAll("g.sz-med").data(meds, (m) => m.lane.key).join((e) => {
      const s = e.append("g").attr("class", "sz-med");
      s.append("line").attr("class", "casing");
      s.append("line").attr("class", "tick");
      return s;
    }).selectAll("line").attr("x1", function () { return X(d3.select(this.parentNode).datum().v); })
      .attr("x2", function () { return X(d3.select(this.parentNode).datum().v); })
      .attr("y1", function () { return d3.select(this.parentNode).datum().lane.y + 2; })
      .attr("y2", function () { return d3.select(this.parentNode).datum().lane.y + LANE_H - 2; });

    // Axis: gridlines + labels for the visible range (powers of 10, or 1-2-5 when zoomed in)
    const [a, b] = [invX(M.left), invX(M.left + PW)];
    const decades = Math.log10(b) - Math.log10(a);
    let ticks = [];
    if (decades > 1.2) {
      const mults = decades > 2.5 ? [1] : [1, 2, 5];
      for (let e = Math.floor(Math.log10(a)); e <= Math.ceil(Math.log10(b)); e++) {
        for (const m of mults) { const v = m * 10 ** e; if (v >= a && v <= b) ticks.push(v); }
      }
    } else {
      ticks = d3.scaleLinear().domain([a, b]).ticks(5);   // zoomed in far: plain round numbers
    }
    gGrid.selectAll("line").data(ticks).join("line")
      .attr("x1", X).attr("x2", X).attr("y1", 2).attr("y2", plotBottom);
    gAxis.attr("transform", `translate(0,${plotBottom})`);
    gAxis.selectAll("text.t").data(ticks).join("text").attr("class", "t")
      .attr("x", X).attr("y", 13).attr("text-anchor", "middle").text((v) => d3.format("~s")(v));
    gAxis.selectAll("text.title").data([null]).join("text").attr("class", "title")
      .attr("x", M.left + PW).attr("y", 27).attr("text-anchor", "end")
      .text(transform.k > 1.001 ? `people affected (log scale) · zoomed ×${d3.format(".2~r")(transform.k)}` : "people affected (log scale)");

    redrawBrush();
    drawMarks();
  }

  // Fade dots outside a size range (the brush while dragging, or the size filter).
  function fadeOutside(range) {
    const out = (d) => !!range && (d.people < Math.max(range[0], 0) || d.people >= range[1]);
    gDots.selectAll("circle").attr("opacity", (p) => p.base * (out(p.d) ? 0.25 : 1));
  }

  // Rings for the selected breach, the hovered one, and any hovered in the detail table.
  function drawMarks() {
    const byId = new Map(points.map((p) => [p.d.id, p]));
    const marks = [];
    if (model?.selectedBreach != null && byId.has(model.selectedBreach)) marks.push({ key: "sel", p: byId.get(model.selectedBreach), cls: "is-selected" });
    if (hoverId != null && byId.has(hoverId) && hoverId !== model?.selectedBreach) marks.push({ key: "hov", p: byId.get(hoverId), cls: "is-hover" });
    for (const id of tableHover ?? []) if (byId.has(id)) marks.push({ key: `t${id}`, p: byId.get(id), cls: "is-hover" });
    gMarks.selectAll("g.sz-mark").data(marks, (m) => m.key).join((e) => {
      const s = e.append("g").attr("class", "sz-mark");
      s.append("circle").attr("class", "casing");
      s.append("circle").attr("class", "ring");
      return s;
    }).attr("class", (m) => `sz-mark ${m.cls}`)
      .call((s) => s.selectAll("circle").attr("cx", function () { return d3.select(this.parentNode).datum().p.x; })
        .attr("cy", function () { return d3.select(this.parentNode).datum().p.y; })
        .attr("r", function () { return d3.select(this.parentNode).datum().p.r + 3; }));
  }

  // ----- Concentration -----
  function lorenz(rows) {
    const people = rows.map((d) => d.people).sort(d3.descending);
    const total = d3.sum(people);
    let acc = 0;
    return { n: people.length, total, pts: people.map((v, i) => ({ f: (i + 1) / people.length, c: (acc += v) / total, i: i + 1 })) };
  }
  function drawConc() {
    if (!model) return;
    const width = Math.max(320, body.clientWidth);
    const CM = { left: 44, right: 16, top: 10, bottom: 34 };
    const W = width - CM.left - CM.right;
    const H = 210;
    cSvg.attr("width", width).attr("height", H + CM.top + CM.bottom);
    const sel = model.lorenzSel;
    const us = model.lorenzUS;
    if (!sel.n) { cSvg.selectAll("*").remove(); return; }
    const minF = Math.min(1 / sel.n, us.n ? 1 / us.n : 1);
    const x = d3.scaleLog().domain([minF, 1]).range([CM.left, CM.left + W]);
    const y = d3.scaleLinear().domain([0, 1]).range([CM.top + H, CM.top]);
    const g = cSvg.selectAll("g.root").data([null]).join("g").attr("class", "root");
    const xt = [1e-4, 1e-3, 1e-2, 1e-1, 1].filter((v) => v >= minF * 0.999);
    g.selectAll("line.gx").data(xt).join("line").attr("class", "gx").attr("x1", x).attr("x2", x).attr("y1", CM.top).attr("y2", CM.top + H);
    g.selectAll("line.gy").data([0.25, 0.5, 0.75, 1]).join("line").attr("class", "gy").attr("x1", CM.left).attr("x2", CM.left + W).attr("y1", y).attr("y2", y);
    g.selectAll("text.tx").data(xt).join("text").attr("class", "tx").attr("x", x).attr("y", CM.top + H + 14).attr("text-anchor", "middle")
      .text((v) => d3.format(v < 0.01 ? ".1%" : ".0%")(v));
    g.selectAll("text.ty").data([0, 0.25, 0.5, 0.75, 1]).join("text").attr("class", "ty").attr("x", CM.left - 6).attr("y", y).attr("dy", "0.32em").attr("text-anchor", "end").text(d3.format(".0%"));
    g.selectAll("text.xtitle").data([null]).join("text").attr("class", "xtitle").attr("x", CM.left + W).attr("y", CM.top + H + 28).attr("text-anchor", "end")
      .text("largest breaches, as a share of all breaches (log scale)");

    const line = d3.line().x((p) => x(p.f)).y((p) => y(p.c)).curve(d3.curveStepAfter);
    const series = model.regionOn
      ? [{ key: "us", pts: us.pts, cls: "us" }, { key: "sel", pts: sel.pts, cls: "sel" }]
      : [{ key: "sel", pts: sel.pts, cls: "sel" }];
    g.selectAll("path.cl").data(series, (s) => s.key).join("path").attr("class", (s) => `cl ${s.cls}`).attr("d", (s) => line(s.pts));

    // Callouts on the selection's curve: the largest breach, the top 1% and top 10%.
    const at = (k) => sel.pts[Math.max(0, Math.min(sel.n, k) - 1)];
    const calls = [{ k: 1, label: "largest breach" }];
    if (sel.n >= 100) calls.push({ k: Math.round(sel.n * 0.01), label: "top 1%" });
    if (sel.n >= 10) calls.push({ k: Math.round(sel.n * 0.1), label: "top 10%" });
    const cg = g.selectAll("g.call").data(calls, (c) => c.label).join((e) => {
      const s = e.append("g").attr("class", "call");
      s.append("circle").attr("r", 4);
      s.append("text").attr("class", "cv");
      s.append("text").attr("class", "cl2");
      return s;
    }).attr("transform", (c) => `translate(${x(at(c.k).f)},${y(at(c.k).c)})`);
    cg.select(".cv").attr("x", 6).attr("y", 14).text((c) => fmtPct(at(c.k).c));
    cg.select(".cl2").attr("x", 6).attr("y", 26).text((c) => `${c.label} (${fmtInt(c.k)})`);

    // Crosshair + tooltip
    const hair = g.selectAll("line.hair").data([null]).join("line").attr("class", "hair").attr("y1", CM.top).attr("y2", CM.top + H).style("display", "none");
    g.selectAll("rect.hit").data([null]).join("rect").attr("class", "hit").attr("x", CM.left).attr("y", CM.top).attr("width", W).attr("height", H)
      .on("pointermove", (event) => {
        const [px] = d3.pointer(event, cSvg.node());
        const f = x.invert(px);
        const k = Math.max(1, Math.min(sel.n, Math.round(f * sel.n)));
        const p = sel.pts[k - 1];
        hair.style("display", null).attr("x1", x(p.f)).attr("x2", x(p.f));
        tip.show((div) => {
          const row = tipRow(div);
          div.append("div").attr("class", "tt-title").text(`Largest ${fmtInt(k)} ${k === 1 ? "breach" : "breaches"} (${d3.format(p.f < 0.01 ? ".2~%" : ".1~%")(p.f)})`);
          row(fmtPct(p.c), `of people affected${model.regionOn ? `, ${model.selLabel}` : ""}`);
          if (model.regionOn && us.n) {
            const u = us.pts[Math.max(0, Math.min(us.n, Math.round(p.f * us.n)) - 1)];
            row(fmtPct(u.c), "US, same share of breaches");
          }
        }, event);
      })
      .on("pointerleave", () => { hair.style("display", "none"); tip.hide(); });
  }

  const ro = new ResizeObserver(() => { drawDist(); drawConc(); });
  ro.observe(body);

  return {
    update({ state, select }) {
      cancelHover();
      const rows = select(["size"]);
      const regionOn = state.filters.region.states.length > 0;
      const byLane = d3.group(rows, (d) => `${d.entityType}|${d.vendor}`);
      model = {
        rows, byLane, regionOn, size: state.filters.size, selectedBreach: state.selectedBreach,
        selLabel: regionOn ? regionLabel(state.filters.region, data) : "All US",
        lorenzSel: lorenz(rows),
        lorenzUS: regionOn ? lorenz(select(["size", "region"])) : { n: 0, pts: [] },
      };
      const tab = state.display.sizeTab;
      tabs.set(tab);
      dist.style("display", tab === "distribution" ? null : "none");
      conc.style("display", tab === "concentration" ? null : "none");
      zoomBtns.style("display", tab === "distribution" ? null : "none");
      resetBtn.attr("disabled", transform.k > 1.001 ? null : true);
      empty.style("display", rows.length ? "none" : null);

      cTitle.text("Share of everyone affected that the largest breaches account for");
      cLegend.selectAll("*").remove();
      for (const [cls, text] of model.regionOn ? [["sel", model.selLabel], ["us", "US"]] : [["sel", "All US"]]) {
        const s = cLegend.append("span").attr("class", "sz-lg");
        s.append("span").attr("class", `sz-k sz-k-line ${cls}`);
        s.append("span").text(text);
      }
      const s = model.lorenzSel;
      const top1 = s.n >= 100 ? s.pts[Math.round(s.n * 0.01) - 1] : null;
      cFoot.text(top1
        ? `Reading it: the largest 1% of breaches (${fmtInt(Math.round(s.n * 0.01))}) account for ${fmtPct(top1.c)} of everyone affected.`
        : s.n ? `Reading it: the largest breach accounts for ${fmtPct(s.pts[0].c)} of everyone affected.` : "");

      drawDist();
      drawConc();
    },
    highlight(h) {
      // Only the detail table's row hover is shown here (one breach -> its dot gets a ring).
      tableHover = h && h.source === "detailTable" ? model.rows.filter(h.test).slice(0, 50).map((d) => d.id) : null;
      drawMarks();
    },
  };
}
