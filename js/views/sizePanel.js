// E. Breach size: Distribution and Top breaches tabs (the second is the concentration curve;
//    its tab is named for the question it answers: what the top breaches account for)
//
// Distribution: one dot per breach on a log axis of people affected. The axis starts a little
//   below 500 (AXIS_MIN) so the potential placeholders (500/501) sit just inside the plot,
//   not on its edge, and can be zoomed into from both sides. Each entity type sits
//   in its own shaded box with two lanes, vendor involved (orange) and no vendor (blue);
//   Business Associates only have the vendor lane (vendor-involved by definition). Crowded
//   lanes are jittered and translucent, sparse ones laid out as a beeswarm. Hollow ring =
//   potential placeholder (500 or 501 people). Dark tick = the lane's median (3+ breaches).
//   - Dots are drawn on a canvas (fast); labels, medians, rings, axis and brushes are SVG.
//   - Zoom: all lanes share one axis (trackpad pinch or Ctrl + wheel; sideways swipe pans;
//     − / + / Reset). While zoomed, a scroll bar under the axis pans (drag), zooms (drag
//     its ends) or jumps (click the track). Dots get bolder and a bit larger as you zoom in.
//   - Hover picks the nearest breach within a few px.
//   - Click breaches to mark them (several allowed; state.selectedBreaches; G highlights
//     their rows and scrolls to the newest); click one again to unmark it. "Deselect all"
//     (left of the zoom buttons) appears while any are marked. Clicking anywhere else in
//     the lanes clears the size filter.
//   - Drag across the lanes to set the size filter; it snaps outward to round numbers:
//     1k, 2k, 5k… unzoomed; zoomed, to the tick marks on screen (every 100 people around
//     15k at full zoom). A tooltip shows the range and how many breaches it holds.
//   - Click an entity type's name area to add it to the filter, click it again to remove it
//     (no Shift needed); grey band on hover, blue band when selected.
//   A headline line above the lanes ("Top 1% of breaches (81): 716M people, 64% of all ›")
//   repeats the Top breaches answer and opens that tab. A hint line under the title reads
//   "Drag across sizes to filter · Click a type to filter"; each part shows until its filter
//   is used.
// Top breaches (concentration): share of all victims (people affected) that the largest
//   breaches account for; x = largest breaches as a share of all breaches (log), y =
//   cumulative share of victims; selection solid, US dashed when a region is picked.
//   Callouts, tooltip and "Reading it" give people counts as well as shares.
// Reads:  dots: select(["size","entityTypes"]) (ignores its own two filters, so every lane
//         stays); concentration: select(["size"]) and, with a region, select(["size","region"]).
// Writes: filters.size, filters.entityTypes; display.sizeTab; selectedBreaches; hover.
// Tasks:  U1T4, U2T2, U2T3.

import { setupPanel, segmented, tooltip, fmtInt, fmtPct, fmtCompact } from "./_panel.js";
import { COLORS, ENTITY_TYPES } from "../constants.js";
import { regionLabel } from "../filters.js";

const d3 = window.d3;

const SIZE_MIN = 500;          // HHS lists breaches of 500+ people
const SIZE_MAX = 2e8;          // just above the largest (Change Healthcare, 192.7M)
const AXIS_MIN = 350;          // axis start: puts the 500s ~9–12px inside the plot (unzoomed)
// Axis position of a size (log10), and back.
const T = (v) => Math.log10(Math.max(v, AXIS_MIN));
const Tinv = (u) => 10 ** u;
// Brush snap points when not zoomed: 1-2-5 steps. The low end snaps to the axis start,
// which means "from 0" in the filter (every breach is 500+).
const NICE = [AXIS_MIN];
for (let e = 3; e <= 8; e++) for (const m of [1, 2, 5]) if (m * 10 ** e <= SIZE_MAX) NICE.push(m * 10 ** e);
// Round values between a and b: the axis's tick marks (and, when zoomed, the brush's snap
// points). Many decades -> 1-2-5 steps; a narrow zoomed window -> finer linear steps
// (e.g. every 100 people around 15k at full zoom).
function roundTicks(a, b, count = 40) {
  let t = d3.scaleLog().domain([a, b]).ticks(count).filter((v) => v >= a && v <= b);
  if (t.length > count * 1.5) t = t.filter((v) => [1, 2, 5].includes(+String(v / 10 ** Math.floor(Math.log10(v))).slice(0, 3)));
  return t.map((v) => +v.toPrecision(10));
}
const HOVER_DELAY = 250;
const PICK_RADIUS = 9;         // px: hover/click picks the nearest dot within this distance
const LANE_H = 26;
const BLOCK_PAD = 5;           // space inside each entity type's box above/below its lanes
const BLOCK_GAP = 8;           // white space between boxes
const M = { left: 198, right: 14 };
const SPARSE = 90;             // lanes with this many dots or fewer are laid out as a beeswarm
const MAX_ZOOM = 64;

const SHORT = {
  "Healthcare Provider": "Provider",
  "Health Plan": "Health plan",
  "Business Associate": "Business associate",
  "Healthcare Clearinghouse": "Clearinghouse",
};
const fmtPeople = (n) => d3.format(".3~s")(n).replace("G", "B");
const fmtDate = d3.utcFormat("%b %-d, %Y");
const rand = (id, salt) => {            // stable jitter per breach, so dots don't jump
  const v = Math.sin(id * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

// Entity type blocks, each with its lanes (vendor first; Business Associates: vendor only).
const BLOCKS = ENTITY_TYPES.map((type) => ({
  type,
  lanes: (type === "Business Associate" ? [true] : [true, false]).map((vendor) => ({ type, vendor, key: `${type}|${vendor}` })),
}));

export function create(el, { data, actions, hover }) {
  const SOURCE = "sizePanel";
  const body = setupPanel(el, "Breach size");
  const header = d3.select(el).select(".panel-header").classed("sz-header", true);
  const zoomBtns = header.append("div").attr("class", "sz-zoom");
  const clearMarks = zoomBtns.append("button").attr("type", "button").attr("class", "tm-btn sz-clear-marks")
    .on("click", () => actions.clearBreaches(SOURCE));
  zoomBtns.append("button").attr("type", "button").attr("class", "tm-btn").attr("aria-label", "Zoom out").text("−")
    .on("click", () => stage.transition().duration(250).call(zoom.scaleBy, 1 / 2));
  zoomBtns.append("button").attr("type", "button").attr("class", "tm-btn").attr("aria-label", "Zoom in").text("+")
    .on("click", () => stage.transition().duration(250).call(zoom.scaleBy, 2));
  const resetBtn = zoomBtns.append("button").attr("type", "button").attr("class", "tm-btn").text("Reset")
    .on("click", () => stage.transition().duration(250).call(zoom.transform, d3.zoomIdentity));
  const tabs = segmented(header.node(), [
    { value: "distribution", label: "Distribution" }, { value: "concentration", label: "Top breaches" },
  ], (v) => actions.setDisplay("sizeTab", v, SOURCE), "Size view");

  // ----- Distribution DOM: back SVG (boxes, labels) / canvas (dots) / front SVG (rest) -----
  const dist = d3.select(body).append("div").attr("class", "sz-dist");
  // Hints on their own line under the title (the header has no room beside it), each shown
  // until its filter is used. The line keeps its space when both are gone, so nothing jumps.
  const hintLine = dist.append("div").attr("class", "view-hint sz-hints");
  // Headline from the Top breaches tab; clicking it opens that tab.
  const teaser = dist.append("button").attr("type", "button").attr("class", "sz-teaser")
    .on("click", () => actions.setDisplay("sizeTab", "concentration", SOURCE));
  const stage = dist.append("div").attr("class", "sz-stage");
  const back = stage.append("svg").attr("class", "sz-back");
  const gCards = back.append("g");
  const gGrid = back.append("g").attr("class", "sz-grid");
  const canvas = stage.append("canvas").attr("class", "sz-canvas");
  const ctx = canvas.node().getContext("2d");
  const front = stage.append("svg").attr("class", "sz-front");
  const clipId = "sz-clip";
  const clipRect = front.append("defs").append("clipPath").attr("id", clipId).append("rect");
  const gMed = front.append("g").attr("clip-path", `url(#${clipId})`);
  const gMarks = front.append("g").attr("clip-path", `url(#${clipId})`);
  const gAxis = front.append("g").attr("class", "sz-axis");
  const gScroll = front.append("g").attr("class", "sz-scroll");
  const gBrush = front.append("g").attr("class", "sz-brush");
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
  let geo = null;               // layout from the last full draw
  let transform = d3.zoomIdentity;
  let pts = [];                 // one per dot: { d, lane, lv, y, r0, base, color, x }
  let quad = null;
  let quadDirty = true;
  let frame = null;             // pending requestAnimationFrame id
  let fadeRange = null;         // size range shown while brushing (before it's committed)
  let hoverId = null;
  let hoverBlock = null;
  let hoverTimer = null;
  let lastPointer = null;
  let down = null;
  let brushing = false;
  let tableHover = null;        // breach ids hovered in the detail table (G), when it exists

  // ----- Scales: xBase maps T(people) to stage x; the zoom works in the same coordinates -----
  const xBase = d3.scaleLinear().domain([T(AXIS_MIN), T(SIZE_MAX)]);
  const zx = () => transform.rescaleX(xBase);
  const X = (v) => zx()(T(v));
  const invX = (px) => Tinv(zx().invert(px));

  // ----- Zoom (pinch / Ctrl+wheel; sideways swipe pans; no drag, since drag = size brush) -----
  const zoom = d3.zoom()
    .scaleExtent([1, MAX_ZOOM])
    .filter((event) => event.type === "wheel" && event.ctrlKey)
    .wheelDelta((event) => -event.deltaY * (event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002)
      * (Math.abs(event.deltaY) < 40 ? 10 : 2.5))
    .on("zoom", (event) => {
      transform = event.transform;
      if (hoverId !== null || hoverTimer) cancelHover();
      schedule();
    });
  stage.call(zoom).on("dblclick.zoom", null);
  stage.on("wheel.pan", (event) => {
    if (event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;   // let the page scroll
    event.preventDefault();
    stage.call(zoom.translateBy, -event.deltaX / transform.k, 0);
  });
  // Redraw at most once per animation frame.
  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = null; drawFrame(); });
  }

  // ----- Size brush (outward snapping to round numbers; finer when zoomed) -----
  const brush = d3.brushX();
  // Snap points: unzoomed, the 1-2-5 steps; zoomed, the tick marks on screen, plus ticks of
  // the same spacing just past each edge (so a drag to the edge still snaps nearby), with
  // the 1-2-5 steps as a last resort.
  function snapPoints() {
    if (transform.k <= 1.001) return NICE;
    const [a, b] = [invX(M.left), invX(M.left + geo.PW)];
    const r = (b / a) ** 0.25;
    const edge = roundTicks(a / r, b * r, 60).filter((v) => v < a || v > b);
    return [...new Set([...NICE, ...roundTicks(a, b), ...edge])].sort((p, q) => p - q);
  }
  function snap([p0, p1]) {
    const pts = snapPoints();
    const v0 = invX(p0);
    const v1 = invX(p1);
    const lo = pts.filter((n) => n <= v0 * 1.000001).at(-1) ?? AXIS_MIN;
    let hi = pts.find((n) => n >= v1 * 0.999999) ?? SIZE_MAX;
    if (hi <= lo) hi = pts.find((n) => n > lo) ?? SIZE_MAX;
    return [lo, hi];
  }
  const toFilter = ([lo, hi]) => {
    const min = lo <= SIZE_MIN ? 0 : lo;
    const max = hi >= SIZE_MAX ? Infinity : hi;
    return min === 0 && max === Infinity ? null : [min, max];
  };
  const rangeText = ([lo, hi]) => {
    const f = toFilter([lo, hi]);
    if (!f) return "Any size";
    if (f[0] === 0) return `Under ${d3.format("~s")(f[1])} people`;
    if (f[1] === Infinity) return `${d3.format("~s")(f[0])}+ people`;
    return `${d3.format("~s")(f[0])} – ${d3.format("~s")(f[1])} people`;
  };
  brush
    .on("start", (event) => {
      if (!event.sourceEvent) return;
      down = d3.pointer(event.sourceEvent, stage.node());
      brushing = true;
      cancelHover();
    })
    .on("brush", (event) => {
      if (!event.sourceEvent || !event.selection || !geo) return;
      const range = snap(event.selection);
      const px = range.map((v) => Math.max(M.left, Math.min(M.left + geo.PW, X(v))));
      fadeRange = toFilter(range) ?? [0, Infinity];
      schedule();
      // Live tooltip: the exact range and how many breaches it would keep.
      const f = toFilter(range);
      const n = f ? model.sizeRows.reduce((acc, d) => acc + (d.people >= f[0] && d.people < f[1] ? 1 : 0), 0) : model.sizeRows.length;
      tip.show((div) => {
        div.append("div").attr("class", "tt-title").text(rangeText(range));
        tipRow(div)(fmtInt(n), n === 1 ? "breach" : "breaches");
      }, event.sourceEvent);
      if (Math.abs(px[0] - event.selection[0]) > 0.5 || Math.abs(px[1] - event.selection[1]) > 0.5) gBrush.call(brush.move, px);
    })
    .on("end", (event) => {
      if (!event.sourceEvent || !model) return;
      brushing = false;
      fadeRange = null;
      tip.hide();
      const [px, py] = d3.pointer(event.sourceEvent, stage.node());
      const isClick = down && Math.hypot(px - down[0], py - down[1]) < 3;
      down = null;
      if (isClick) {
        const p = pick(px, py);
        if (p) {
          // A breach: mark it, or unmark it if it was marked; the size filter stays.
          actions.toggleBreach(p.d.id, SOURCE);
        } else if (model.size) {
          // Anywhere else: clear the size filter (marked breaches stay).
          actions.setSize(null, SOURCE);
        } else {
          redrawBrush();
        }
        return;
      }
      actions.setSize(event.selection ? toFilter(snap(event.selection)) : null, SOURCE);
    });

  function redrawBrush() {
    if (!geo || !model) return;
    const s = model.size;
    const px = s ? [X(Math.max(s[0], AXIS_MIN)), X(Math.min(s[1], SIZE_MAX))].map((v) => Math.max(M.left, Math.min(M.left + geo.PW, v))) : null;
    gBrush.call(brush.move, px && px[1] - px[0] > 0.5 ? px : null);
  }

  // ----- Scroll bar (only while zoomed): its thumb is the visible window -----
  const sbBrush = d3.brushX()
    .on("brush", (event) => {
      if (!event.sourceEvent || !event.selection || !geo) return;
      setWindow(...event.selection);                 // drag = pan, drag an end = zoom
    })
    .on("end", (event) => {
      if (!event.sourceEvent || !geo || event.selection) return;
      // Clicked the track: center the window there, same zoom.
      const [px] = d3.pointer(event.sourceEvent, stage.node());
      const w = geo.PW / transform.k;
      const s0 = Math.max(M.left, Math.min(M.left + geo.PW - w, px - w / 2));
      setWindow(s0, s0 + w);
    });
  // Show the base-scale window [s0, s1] across the whole plot.
  function setWindow(s0, s1) {
    const k = Math.min(MAX_ZOOM, Math.max(1, geo.PW / Math.max(1, s1 - s0)));
    stage.call(zoom.transform, d3.zoomIdentity.translate(M.left - k * s0, 0).scale(k));
  }

  // ----- Picking and hover -----
  function pick(x, y) {
    if (quadDirty) {
      quad = d3.quadtree().x((p) => p.x).y((p) => p.y)
        .addAll(pts.filter((p) => p.x >= M.left - 3 && p.x <= M.left + (geo?.PW ?? 0) + 3));
      quadDirty = false;
    }
    return quad.find(x, y, PICK_RADIUS) ?? null;
  }
  gBrush.on("pointermove.hover", (event) => {
    lastPointer = event;
    if (brushing || !model) return;
    const [x, y] = d3.pointer(event, stage.node());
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
    if (!brushing) tip.hide();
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
    if (model.marked.has(d.id)) div.append("div").attr("class", "tt-section").text("Marked · click again to unmark");
  }
  function buildBlockTip(div, b) {
    const rows = b.lanes.flatMap((l) => model.byLane.get(l.key) ?? []);
    const row = tipRow(div);
    div.append("div").attr("class", "tt-title").text(b.type);
    row(fmtInt(rows.length), "breaches");
    if (rows.length) {
      row(d3.format(",.0f")(d3.median(rows, (d) => d.people)), "median people affected");
      row(fmtPct(d3.mean(rows, (d) => (d.vendor ? 1 : 0))), "vendor involved");
    }
  }

  // ----- Layout (on update / resize) -----
  function layout() {
    const width = Math.max(320, body.clientWidth);
    const PW = width - M.left - M.right;
    let y = 2;
    const blocks = BLOCKS.map((b) => {
      const top = y;
      const lanes = b.lanes.map((l, i) => ({ ...l, y: top + BLOCK_PAD + i * LANE_H }));
      const bottom = top + BLOCK_PAD * 2 + lanes.length * LANE_H;
      y = bottom + BLOCK_GAP;
      return { ...b, top, bottom, lanes };
    });
    const plotBottom = blocks.at(-1).bottom;
    return { width, PW, blocks, lanes: blocks.flatMap((b) => b.lanes), plotBottom, height: plotBottom + 50 };
  }

  // Dot positions that don't depend on zoom: y (jitter, or beeswarm at the base scale).
  function placeDots() {
    pts = [];
    for (const lane of geo.lanes) {
      const rows = model.byLane.get(lane.key) ?? [];
      const n = rows.length;
      const r0 = n > 2000 ? 1.8 : n > SPARSE ? 2.2 : 3;
      const base = n > SPARSE ? Math.min(0.85, Math.max(0.16, 9 / Math.sqrt(n))) : 0.9;
      const color = lane.vendor ? COLORS.vendor : COLORS.direct;
      const bx = (d) => xBase(T(d.people));
      if (n <= SPARSE) {
        const nodes = rows.map((d) => ({ d, x: bx(d), y: lane.y + LANE_H / 2 }));
        const sim = d3.forceSimulation(nodes)
          .force("x", d3.forceX((nd) => bx(nd.d)).strength(1))
          .force("y", d3.forceY(lane.y + LANE_H / 2).strength(0.1))
          .force("c", d3.forceCollide(r0 + 0.5)).stop();
        for (let i = 0; i < 120; i++) sim.tick();
        for (const nd of nodes) {
          pts.push({ d: nd.d, lane, r0, base, color, lv: T(nd.d.people),
            y: Math.max(lane.y + r0 + 2, Math.min(lane.y + LANE_H - r0 - 2, nd.y)) });
        }
      } else {
        for (const d of rows) {
          pts.push({ d, lane, r0, base, color, lv: T(d.people),
            y: lane.y + 3 + r0 + rand(d.id, 1) * (LANE_H - 6 - 2 * r0) });
        }
      }
    }
  }

  // ----- Full draw (update / resize): boxes, labels, canvas size, dots, the rest -----
  function drawAll() {
    if (!model) return;
    geo = layout();
    const { width, PW, blocks, plotBottom, height } = geo;
    xBase.range([M.left, M.left + PW]);
    stage.style("height", `${height}px`);
    back.attr("width", width).attr("height", height);
    front.attr("width", width).attr("height", height);
    const dpr = window.devicePixelRatio || 1;
    canvas.attr("width", Math.round(width * dpr)).attr("height", Math.round(plotBottom * dpr))
      .style("width", `${width}px`).style("height", `${plotBottom}px`);
    clipRect.attr("x", M.left - 1).attr("y", 0).attr("width", PW + 2).attr("height", plotBottom + 2);
    zoom.extent([[M.left, 0], [M.left + PW, plotBottom]]).translateExtent([[M.left, 0], [M.left + PW, plotBottom]]);
    // Keep the zoom inside the (possibly resized) extent.
    if (transform.k > 1) stage.call(zoom.transform, transform);

    // Boxes per entity type (shaded like the timeline's charts), lane backgrounds, labels.
    const picked = new Set(model.entityTypes);
    const g = gCards.selectAll("g.sz-block").data(blocks, (b) => b.type).join((e) => {
      const s = e.append("g").attr("class", "sz-block");
      s.append("rect").attr("class", "sz-card");
      s.append("g").attr("class", "sz-lanes");
      s.append("text").attr("class", "sz-type");
      s.append("rect").attr("class", "sz-label-hit")
        .on("pointerenter", (event, b) => blockEnter(b, event))
        .on("pointermove", (event) => { lastPointer = event; tip.move(event); })
        .on("pointerleave", blockLeave)
        .on("click", (event, b) => actions.clickValue("entityTypes", b.type, true, SOURCE));   // click = add/remove
      return s;
    });
    g.classed("is-picked", (b) => picked.has(b.type)).classed("is-hover", (b) => b.type === hoverBlock);
    g.select(".sz-card").attr("x", 0).attr("y", (b) => b.top).attr("width", M.left + PW + 6)
      .attr("height", (b) => b.bottom - b.top).attr("rx", 6);
    g.select(".sz-type").attr("x", 10)
      .attr("y", (b) => (b.top + b.bottom) / 2).attr("dy", "0.35em").text((b) => SHORT[b.type]);
    g.select(".sz-label-hit").attr("x", 0).attr("y", (b) => b.top).attr("width", M.left - 2).attr("height", (b) => b.bottom - b.top);
    g.select(".sz-lanes").selectAll("g.sz-lane").data((b) => b.lanes, (l) => l.key).join((e) => {
      const s = e.append("g").attr("class", "sz-lane");
      s.append("rect").attr("class", "sz-lane-bg");
      s.append("text").attr("class", "sz-sub");
      return s;
    }).call((s) => s.select(".sz-lane-bg").attr("x", M.left).attr("y", (l) => l.y + 1).attr("width", PW).attr("height", LANE_H - 2).attr("rx", 3))
      .call((s) => s.select(".sz-sub").attr("x", M.left - 6).attr("y", (l) => l.y + LANE_H / 2).attr("dy", "0.35em")
        .text((l) => `${l.vendor ? "vendor" : "no vendor"} ${fmtInt(model.byLane.get(l.key)?.length ?? 0)}`));

    brush.extent([[M.left, 0], [M.left + PW, plotBottom]]);
    gBrush.call(brush);
    sbBrush.extent([[M.left, plotBottom + 34], [M.left + PW, plotBottom + 44]]);
    gScroll.call(sbBrush);
    placeDots();
    drawFrame();
  }

  function blockEnter(b, event) {
    lastPointer = event;
    hoverBlock = b.type;
    gCards.selectAll("g.sz-block").classed("is-hover", (x) => x.type === hoverBlock);
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => tip.show((div) => buildBlockTip(div, b), lastPointer), HOVER_DELAY);
  }
  function blockLeave() {
    hoverBlock = null;
    gCards.selectAll("g.sz-block").classed("is-hover", false);
    clearTimeout(hoverTimer);
    tip.hide();
  }

  // ----- Per-frame draw (zoom, pan, brushing): dots, medians, marks, axis, scroll bar -----
  function drawFrame() {
    if (!geo || !model) return;
    const { width, PW, plotBottom } = geo;
    const s = zx();
    const k = transform.k;
    const dpr = window.devicePixelRatio || 1;

    // Dots get bolder and a little bigger as you zoom in (they spread apart).
    const rScale = Math.min(1.7, 1 + 0.18 * Math.log2(k));
    const alphaBoost = k ** 0.6;
    const range = fadeRange ?? model.size;
    const out = (d) => !!range && (d.people < range[0] || d.people >= range[1]);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, plotBottom);
    ctx.save();
    ctx.beginPath();
    ctx.rect(M.left, 0, PW, plotBottom);
    ctx.clip();
    ctx.lineWidth = 1.2;
    for (const p of pts) {
      p.x = s(p.lv);
      if (p.x < M.left - 6 || p.x > M.left + PW + 6) continue;
      const r = p.r0 * rScale;
      ctx.globalAlpha = Math.min(0.95, p.base * alphaBoost) * (out(p.d) ? 0.25 : 1);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, 2 * Math.PI);
      if (p.d.placeholder) { ctx.strokeStyle = p.color; ctx.stroke(); } else { ctx.fillStyle = p.color; ctx.fill(); }
    }
    ctx.restore();
    quadDirty = true;

    // Medians (lanes with 3+ breaches)
    const meds = geo.lanes.map((lane) => {
      const rows = model.byLane.get(lane.key) ?? [];
      return { lane, v: rows.length >= 3 ? d3.median(rows, (d) => d.people) : null };
    }).filter((m) => m.v !== null && X(m.v) >= M.left && X(m.v) <= M.left + PW);   // only medians in view
    gMed.selectAll("g.sz-med").data(meds, (m) => m.lane.key).join((e) => {
      const g = e.append("g").attr("class", "sz-med");
      g.append("line").attr("class", "casing");
      g.append("line").attr("class", "tick");
      return g;
    }).attr("transform", (m) => `translate(${X(m.v)},0)`)
      .selectAll("line").attr("x1", 0).attr("x2", 0)
      .attr("y1", function () { return d3.select(this.parentNode).datum().lane.y + 2; })
      .attr("y2", function () { return d3.select(this.parentNode).datum().lane.y + LANE_H - 2; });

    drawAxis();
    drawScrollbar();
    if (!brushing) redrawBrush();        // never reset the brush while it's being dragged
    drawMarks();
    resetBtn.attr("disabled", k > 1.001 ? null : true);
  }

  // Axis: a short tick at every round value; labels fade in as there's room, most
  // important first (1, 10, 100… then 5s, then 2s…), so they never jump between sets.
  function drawAxis() {
    const { PW, plotBottom } = geo;
    const [a, b] = [invX(M.left), invX(M.left + PW)];
    const cands = roundTicks(a, b);
    const lead = (v) => Math.round(v / 10 ** Math.floor(Math.log10(v)) * 1000) / 1000;
    // Significant digits (600 → 1, 550 → 2, 555 → 3): rounder numbers get labels first when zoomed in.
    const sig = (v) => String(Math.round(v)).replace(/0+$/, "").length;
    const rank = (v) => (sig(v) === 1 ? { 1: 0, 5: 1, 2: 2 }[lead(v)] ?? 3 : 2 + sig(v));
    const order = [...cands].sort((p, q) => rank(p) - rank(q) || p - q);
    const placed = [];
    for (const v of order) {
      const x = X(v);
      if (placed.every((u) => Math.abs(X(u) - x) >= 40)) placed.push(v);
    }
    const labeled = new Set(placed);
    gAxis.attr("transform", `translate(0,${plotBottom})`);
    const t = gAxis.selectAll("g.tk").data(cands, (v) => v).join((e) => {
      const g = e.append("g").attr("class", "tk");
      g.append("line").attr("class", "mark");
      g.append("text").attr("class", "t").attr("y", 16).attr("text-anchor", "middle");
      return g;
    }).attr("transform", (v) => `translate(${X(v)},0)`).classed("is-labeled", (v) => labeled.has(v));
    t.select(".mark").attr("y1", 2).attr("y2", (v) => (labeled.has(v) ? 7 : 4));
    t.select(".t").text((v) => d3.format("~s")(v));
    gAxis.selectAll("line.base").data([null]).join("line").attr("class", "base").attr("x1", M.left).attr("x2", M.left + PW).attr("y1", 1.5).attr("y2", 1.5);
    gAxis.selectAll("text.title").data([null]).join("text").attr("class", "title")
      .attr("x", M.left + PW).attr("y", 29).attr("text-anchor", "end")
      .text(transform.k > 1.001 ? `people affected (log scale) · zoomed ×${d3.format(".2~r")(transform.k)}` : "people affected (log scale)");
    // Gridlines in the lanes for the labeled values.
    gGrid.selectAll("line").data(placed, (v) => v).join("line")
      .attr("x1", X).attr("x2", X).attr("y1", 2).attr("y2", plotBottom);
  }

  function drawScrollbar() {
    const zoomed = transform.k > 1.001;
    gScroll.style("display", zoomed ? null : "none");
    if (!zoomed) return;
    const { PW, plotBottom } = geo;
    gScroll.selectAll("rect.track").data([null]).join("rect").attr("class", "track").lower()
      .attr("x", M.left).attr("y", plotBottom + 36).attr("width", PW).attr("height", 6).attr("rx", 3);
    // Thumb = the visible window on the base (unzoomed) scale.
    const w0 = transform.invertX(M.left);
    const w1 = transform.invertX(M.left + PW);
    gScroll.call(sbBrush.move, [w0, w1]);
  }

  // Rings for the marked breach, the hovered one, and any hovered in the detail table.
  function drawMarks() {
    if (!geo) return;
    const byId = new Map(pts.map((p) => [p.d.id, p]));
    const rScale = Math.min(1.7, 1 + 0.18 * Math.log2(transform.k));
    const marks = [];
    for (const id of model?.marked ?? []) if (byId.has(id)) marks.push({ key: `m${id}`, p: byId.get(id), cls: "is-selected" });
    if (hoverId != null && byId.has(hoverId) && !model?.marked.has(hoverId)) marks.push({ key: "hov", p: byId.get(hoverId), cls: "is-hover" });
    for (const id of tableHover ?? []) if (byId.has(id)) marks.push({ key: `t${id}`, p: byId.get(id), cls: "is-hover" });
    gMarks.selectAll("g.sz-mark").data(marks, (m) => m.key).join((e) => {
      const g = e.append("g").attr("class", "sz-mark");
      g.append("circle").attr("class", "casing");
      g.append("circle").attr("class", "ring");
      return g;
    }).attr("class", (m) => `sz-mark ${m.cls}`)
      .attr("transform", (m) => `translate(${m.p.x},${m.p.y})`)
      .selectAll("circle").attr("r", function () { return d3.select(this.parentNode).datum().p.r0 * rScale + 3; });
  }

  // ----- Concentration -----
  function lorenz(rows) {
    const people = rows.map((d) => d.people).sort(d3.descending);
    const total = d3.sum(people);
    let acc = 0;
    return { n: people.length, total, pts: people.map((v, i) => { acc += v; return { f: (i + 1) / people.length, c: acc / total, p: acc, i: i + 1 }; }) };
  }
  function drawConc() {
    if (!model) return;
    const width = Math.max(320, body.clientWidth);
    const CM = { left: 58, right: 16, top: 10, bottom: 40 };
    const W = width - CM.left - CM.right;
    const H = 200;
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
    // Axis labels
    g.selectAll("text.xtitle").data([null]).join("text").attr("class", "xtitle").attr("x", CM.left + W / 2).attr("y", CM.top + H + 32).attr("text-anchor", "middle")
      .text("Largest breaches, as a share of all breaches (log scale)");
    g.selectAll("text.ytitle").data([null]).join("text").attr("class", "ytitle")
      .attr("transform", `translate(14,${CM.top + H / 2}) rotate(-90)`).attr("text-anchor", "middle")
      .text("Share of all victims");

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
    cg.select(".cv").attr("x", 6).attr("y", 14).text((c) => `${fmtPct(at(c.k).c)} · ${fmtCompact(at(c.k).p)} people`);
    cg.select(".cl2").attr("x", 6).attr("y", 26).text((c) => `${c.label} (${fmtInt(c.k)})`);

    // Crosshair + tooltip: "Largest 81 breaches (top 1%) affected 64% of victims"
    const hair = g.selectAll("line.hair").data([null]).join("line").attr("class", "hair").attr("y1", CM.top).attr("y2", CM.top + H).style("display", "none");
    g.selectAll("rect.hit").data([null]).join("rect").attr("class", "hit").attr("x", CM.left).attr("y", CM.top).attr("width", W).attr("height", H)
      .on("pointermove", (event) => {
        const [px] = d3.pointer(event, cSvg.node());
        const f = x.invert(px);
        const k = Math.max(1, Math.min(sel.n, Math.round(f * sel.n)));
        const p = sel.pts[k - 1];
        hair.style("display", null).attr("x1", x(p.f)).attr("x2", x(p.f));
        tip.show((div) => {
          div.append("div").attr("class", "tt-title")
            .text(`Largest ${fmtInt(k)} ${k === 1 ? "breach" : "breaches"} (top ${d3.format(p.f < 0.01 ? ".2~%" : ".1~%")(p.f)})`);
          const line1 = div.append("div").attr("class", "tt-row");
          line1.append("span").attr("class", "tt-label").text("affected");
          line1.append("span").attr("class", "tt-value").text(`${fmtCompact(p.p)} people`);
          line1.append("span").attr("class", "tt-label").text(`· ${fmtPct(p.c)} of victims${model.regionOn ? ` in ${model.selLabel}` : ""}`);
          if (model.regionOn && us.n) {
            const u = us.pts[Math.max(0, Math.min(us.n, Math.round(p.f * us.n)) - 1)];
            const line2 = div.append("div").attr("class", "tt-row");
            line2.append("span").attr("class", "tt-label").text("US: the same share of breaches affected");
            line2.append("span").attr("class", "tt-value").text(fmtPct(u.c));
          }
        }, event);
      })
      .on("pointerleave", () => { hair.style("display", "none"); tip.hide(); });
  }

  const ro = new ResizeObserver(() => { drawAll(); drawConc(); });
  ro.observe(body);

  return {
    update({ state, select }) {
      cancelHover();
      const rows = select(["size", "entityTypes"]);
      const regionOn = state.filters.region.states.length > 0;
      const concRows = select(["size"]);
      model = {
        rows, sizeRows: concRows, regionOn,
        byLane: d3.group(rows, (d) => `${d.entityType}|${d.vendor}`),
        size: state.filters.size, entityTypes: state.filters.entityTypes, marked: new Set(state.selectedBreaches),
        selLabel: regionOn ? regionLabel(state.filters.region, data) : "All US",
        lorenzSel: lorenz(concRows),
        lorenzUS: regionOn ? lorenz(select(["size", "region"])) : { n: 0, pts: [] },
      };
      const hints = [
        !state.filters.size && "Drag across sizes to filter",
        !state.filters.entityTypes.length && "Click a type to filter",
      ].filter(Boolean);
      hintLine.text(hints.join(" · ") || "\u00a0").style("visibility", hints.length ? null : "hidden");
      const tab = state.display.sizeTab;
      tabs.set(tab);
      dist.style("display", tab === "distribution" ? null : "none");
      conc.style("display", tab === "concentration" ? null : "none");
      // Hidden but still taking up its space, so the tabs stay put when switching.
      zoomBtns.style("visibility", tab === "distribution" ? null : "hidden");
      const nMarked = state.selectedBreaches.length;
      clearMarks.style("display", nMarked ? null : "none").text(`Deselect all (${nMarked})`);
      empty.style("display", rows.length ? "none" : null);

      cTitle.text("Share of all victims affected by the largest breaches");
      cLegend.selectAll("*").remove();
      for (const [cls, text] of model.regionOn ? [["sel", model.selLabel], ["us", "US"]] : [["sel", "All US"]]) {
        const s = cLegend.append("span").attr("class", "sz-lg");
        s.append("span").attr("class", `sz-k sz-k-line ${cls}`);
        s.append("span").text(text);
      }
      const s = model.lorenzSel;
      const top1 = s.n >= 100 ? s.pts[Math.round(s.n * 0.01) - 1] : null;
      cFoot.text(top1
        ? `Reading it: the largest 1% of breaches (${fmtInt(Math.round(s.n * 0.01))}) affected ${fmtCompact(top1.p)} people, ${fmtPct(top1.c)} of all victims.`
        : s.n ? `Reading it: the largest breach affected ${fmtCompact(s.pts[0].p)} people, ${fmtPct(s.pts[0].c)} of all victims.` : "");
      // Same headline on the All breaches tab, as a way into Top breaches.
      // Styled like Vendor involvement's largest-breach link.
      teaser.style("display", s.n ? null : "none").text("");
      if (s.n) {
        const head = top1 ? `Top 1% of breaches (${fmtInt(Math.round(s.n * 0.01))})` : "Largest breach";
        const pt = top1 ?? s.pts[0];
        teaser.text(`${head}: ${fmtCompact(pt.p)} people, ${fmtPct(pt.c)} of all ›`);
      }

      drawAll();
      drawConc();
    },
    highlight(h) {
      // Only the detail table's row hover is shown here (one breach -> its dot gets a ring).
      tableHover = h && h.source === "detailTable" ? model.rows.filter(h.test).slice(0, 50).map((d) => d.id) : null;
      drawMarks();
    },
  };
}
