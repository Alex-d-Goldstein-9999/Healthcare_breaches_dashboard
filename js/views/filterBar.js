// A. Filter bar
//
// Shows:  one row of menu buttons, each showing its current value:
//           Period (presets + custom years), Region (search, Census regions, + neighbors),
//           Size (quick-picks + log-scale slider), Breach type, Entity type (checklists),
//           Vendor involvement, Storage location (checklist), Placeholders;
//         below it, one removable chip per active filter and a Reset link.
//         Every option shows a live count of the breaches it would give, using all the
//         OTHER filters (each menu ignores its own filter, like the views).
// Reads:  state.filters, select(except), data.
// Writes: every filter, through ctx.actions. Changes apply immediately.
// Tasks:  all; size quick-pick for U1T4, placeholders "only" for U2T4.

import { fmtInt } from "./_panel.js";
import {
  describeFilters, regionLabel, regionSets, dateRangeLabel, yearRange, sizeLabel,
} from "../filters.js";
import {
  ENTITY_TYPES, BREACH_TYPES, LOCATIONS, CENSUS_REGIONS, SIZE_QUICK_PICKS, NOTES,
} from "../constants.js";

const d3 = window.d3;

// ---------- Small helpers ----------

const sameRange = (a, b) =>
  (a === null && b === null) || (!!a && !!b && +a[0] === +b[0] && +a[1] === +b[1]);

function countBy(rows, key) {
  return d3.rollup(rows, (v) => v.length, (d) => d[key]);
}

function countLists(rows, key) {
  const m = new Map();
  for (const d of rows) for (const v of d[key]) m.set(v, (m.get(v) ?? 0) + 1);
  return m;
}

function listValue(values) {
  if (!values.length) return "All";
  return values.length === 1 ? values[0] : `${values.length} selected`;
}

// A checklist or radio list. items: [{ value, label, tag?, count, checked, indeterminate?, hidden? }]
function renderOptions(container, items, { type = "checkbox", name = null, onChange }) {
  container.selectAll("label.fb-option")
    .data(items, (d) => d.value)
    .join((enter) => {
      const l = enter.append("label").attr("class", "fb-option");
      l.append("input").attr("type", type).attr("name", name);
      const t = l.append("span").attr("class", "fb-option-text");
      t.append("span").attr("class", "fb-option-label");
      t.append("span").attr("class", "fb-option-tag");
      l.append("span").attr("class", "fb-count");
      return l;
    })
    .classed("is-zero", (d) => d.count === 0)
    .classed("is-hidden", (d) => !!d.hidden)
    .call((l) => l.select("input")
      .property("checked", (d) => !!d.checked)
      .property("indeterminate", (d) => !!d.indeterminate)
      // Re-bound on every render so the handler always sees the current filters.
      .on("change", (event, d) => onChange(d, event)))
    .call((l) => l.select(".fb-option-label").text((d) => d.label))
    .call((l) => l.select(".fb-option-tag").text((d) => d.tag ?? ""))
    .call((l) => l.select(".fb-count")
      .text((d) => (d.count == null ? "" : fmtInt(d.count)))
      .attr("title", (d) => (d.count == null ? null : `${fmtInt(d.count)} breaches with your other filters`)));
}

// A group of options. Its title row names the group (left) and says what the grey
// numbers are (right); pass countLabel = null for groups without counts.
function addSection(parent, title, countLabel = "breaches") {
  const s = parent.append("div").attr("class", "fb-section");
  if (title || countLabel) {
    const t = s.append("div").attr("class", "fb-section-title");
    t.append("span").text(title ?? "");
    if (countLabel) t.append("span").attr("class", "fb-count-label").text(countLabel);
  }
  return s;
}

function addNote(parent, text) {
  return parent.append("p").attr("class", "fb-note").text(text);
}

// ---------- The view ----------

export function create(el, { data, actions }) {
  const SOURCE = "filterBar";
  const root = d3.select(el);
  const row = root.append("div").attr("class", "fb-row");
  row.append("h2").attr("class", "fb-title").text("A. Filters");
  const chipRow = root.append("div").attr("class", "chip-row fb-chips");
  const chipList = chipRow.append("span").attr("class", "chip-row");

  // ----- Menu buttons and their popovers -----
  const controls = new Map();
  let openKey = null;

  function addControl(key, name, width = 280) {
    const wrap = row.append("div").attr("class", "fb-control");
    const button = wrap.append("button")
      .attr("type", "button").attr("class", "fb-button")
      .attr("aria-haspopup", "dialog").attr("aria-expanded", "false");
    button.append("span").attr("class", "fb-name").text(name);
    const value = button.append("span").attr("class", "fb-value");
    button.append("span").attr("class", "fb-caret").attr("aria-hidden", "true").text("▾");
    const pop = wrap.append("div")
      .attr("class", "fb-pop").attr("role", "dialog").attr("aria-label", `${name} filter`)
      .style("width", `${width}px`).attr("hidden", true);
    const body = pop.append("div").attr("class", "fb-pop-body");
    const foot = pop.append("div").attr("class", "fb-pop-foot");
    foot.append("button").attr("type", "button").attr("class", "fb-link").text("Clear")
      .on("click", () => actions.clearFilter(key, SOURCE));
    foot.append("button").attr("type", "button").attr("class", "fb-done").text("Done")
      .on("click", () => close(true));
    button.on("click", () => (openKey === key ? close(false) : open(key)));
    const c = { key, name, wrap, button, value, pop, body };
    controls.set(key, c);
    return c;
  }

  function open(key) {
    close(false);
    const c = controls.get(key);
    openKey = key;
    c.pop.attr("hidden", null).classed("align-right", false);
    c.button.attr("aria-expanded", "true");
    // Keep the popover on screen near the right edge.
    const r = c.pop.node().getBoundingClientRect();
    if (r.right > window.innerWidth - 8) c.pop.classed("align-right", true);
    const first = c.pop.node().querySelector("input[type=search], input, select, button");
    first?.focus();
  }

  function close(returnFocus) {
    if (!openKey) return;
    const c = controls.get(openKey);
    c.pop.attr("hidden", true);
    c.button.attr("aria-expanded", "false");
    openKey = null;
    if (returnFocus) c.button.node().focus();
  }

  document.addEventListener("pointerdown", (event) => {
    if (openKey && !controls.get(openKey).wrap.node().contains(event.target)) close(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && openKey) close(true);
  });

  // Controls are added left to right in this order.
  // ----- Period -----
  const period = addControl("dateRange", "Period", 300);
  const firstDate = d3.min(data.breaches, (d) => d.date);
  const lastDate = d3.max(data.breaches, (d) => d.date);
  const firstYear = firstDate.getUTCFullYear();
  const lastYear = lastDate.getUTCFullYear();
  const lastFullYear = data.meta.partialYears.includes(lastYear) ? lastYear - 1 : lastYear;
  const fmtDay = d3.utcFormat("%b %-d");
  const PRESETS = [
    { value: "all", label: "All years", tag: `${firstYear}–${lastYear}`, range: null },
    { value: "last5", label: "Last 5 full years", tag: `${lastFullYear - 4}–${lastFullYear}`,
      range: yearRange(lastFullYear - 4, lastFullYear) },
    { value: "last3", label: "Last 3 full years", tag: `${lastFullYear - 2}–${lastFullYear}`,
      range: yearRange(lastFullYear - 2, lastFullYear) },
  ];
  if (lastFullYear < lastYear) {
    PRESETS.push({ value: "ytd", label: `${lastYear} so far`, tag: `through ${fmtDay(lastDate)}`,
      range: yearRange(lastYear, lastYear) });
  }
  const presetSection = addSection(period.body, null);
  const custom = addSection(period.body, "Custom years").classed("fb-custom", true);
  const years = d3.range(firstYear, lastYear + 1);
  const fromSel = custom.append("select").attr("aria-label", "From year");
  custom.append("span").attr("class", "fb-to").text("to");
  const toSel = custom.append("select").attr("aria-label", "To year");
  const customCount = custom.append("span").attr("class", "fb-count fb-custom-count");
  for (const sel of [fromSel, toSel]) {
    sel.selectAll("option").data(years).join("option").attr("value", (d) => d).text((d) => d);
    sel.on("change", () => {
      let a = +fromSel.property("value");
      let b = +toSel.property("value");
      if (a > b) [a, b] = [b, a];
      if (a === firstYear && b === lastYear) actions.clearFilter("dateRange", SOURCE);
      else actions.setYears(a, b, SOURCE);
    });
  }
  addNote(period.body,
    `Data starts ${fmtDay(firstDate)}, ${firstYear} and runs through ${fmtDay(lastDate)}, ${lastYear}. ` +
    "Brush the timeline to pick quarters.");

  // ----- Region -----
  const region = addControl("region", "Region", 300);
  const search = region.body.append("input")
    .attr("type", "search").attr("class", "fb-search")
    .attr("placeholder", "Search states").attr("aria-label", "Search states");
  const nbrLabel = region.body.append("label").attr("class", "fb-option fb-toggle");
  const nbrInput = nbrLabel.append("input").attr("type", "checkbox")
    .on("change", (event) => actions.setWithNeighbors(event.target.checked, SOURCE));
  nbrLabel.append("span").attr("class", "fb-option-text").text("Include neighboring states");
  const regionsSection = addSection(region.body, "Census regions");
  const statesSection = addSection(region.body, "States");
  addNote(region.body, NOTES.noState);
  const statesByName = [...data.states].sort((a, b) => d3.ascending(a.name, b.name));
  search.on("input", () => last && renderRegion(last));

  // ----- Size -----
  const size = addControl("size", "Size", 340);
  const pickRow = addSection(size.body, "Quick picks", null).append("div").attr("class", "fb-picks");
  const readout = size.body.append("div").attr("class", "fb-readout");
  const slider = buildSizeSlider(size.body.append("div").attr("class", "fb-slider"), {
    onBrush: (range) => readout.text(range ? `${sizeLabel(range)} people` : ""),
    onCommit: (range) => actions.setSize(range, SOURCE),
  });
  addNote(size.body, "People affected per breach, on a log scale. Drag across the bars to pick a custom range.");

  // ----- Breach type -----
  const btype = addControl("breachTypes", "Breach type", 300);
  const btypeList = addSection(btype.body, null);
  addNote(btype.body, NOTES.multiValued);

  // ----- Entity type -----
  const entity = addControl("entityTypes", "Entity", 280);
  const entityList = addSection(entity.body, null);

  // ----- Vendor involvement -----
  const vendor = addControl("vendor", "Vendor involvement", 300);
  const vendorList = addSection(vendor.body, null);
  addNote(vendor.body, NOTES.vendor);
  const VENDOR_OPTIONS = [
    { value: "all", label: "All breaches" },
    { value: "vendor", label: "Vendor involved" },
    { value: "direct", label: "No vendor involved" },
  ];

  // ----- Storage location -----
  const loc = addControl("locations", "Storage location", 300);
  const locList = addSection(loc.body, null);
  addNote(loc.body, NOTES.multiValued);

  // ----- Placeholders -----
  const ph = addControl("placeholders", "Potential placeholders", 320);
  const phList = addSection(ph.body, null);
  addNote(ph.body, NOTES.placeholders);
  const PH_OPTIONS = [
    { value: "include", label: "Include them" },
    { value: "exclude", label: "Exclude them" },
    { value: "only", label: "Show only potential placeholders" },
  ];

  // ---------- Rendering ----------

  let last = null; // last { state, select }, for re-rendering the region list while typing

  function setButton(c, text, active) {
    c.value.text(text).attr("title", text);
    c.wrap.classed("is-active", active);
  }

  function renderRegion({ state, select }) {
    const f = state.filters.region;
    const rows = select(["region"]);
    const counts = countBy(rows, "state");
    const { picked, neighbors } = regionSets(f, data.stateByCode);
    const q = search.property("value").trim().toLowerCase();

    nbrInput.property("checked", f.withNeighbors);
    regionsSection.classed("is-hidden", q.length > 0);
    renderOptions(regionsSection, CENSUS_REGIONS.map((r) => {
      const n = r.states.filter((s) => picked.has(s)).length;
      return {
        value: r.name, label: r.name, tag: `${r.states.length} states`,
        count: d3.sum(r.states, (s) => counts.get(s) ?? 0),
        checked: n === r.states.length, indeterminate: n > 0 && n < r.states.length, states: r.states,
      };
    }), {
      onChange: (d) => {
        const all = d.states.every((s) => picked.has(s));
        const next = all ? f.states.filter((s) => !d.states.includes(s))
                         : [...f.states, ...d.states.filter((s) => !picked.has(s))];
        actions.setRegion(next, SOURCE);
      },
    });
    renderOptions(statesSection, statesByName.map((s) => ({
      value: s.code, label: s.name,
      tag: neighbors.has(s.code) ? "neighbor" : "",
      count: counts.get(s.code) ?? 0,
      checked: picked.has(s.code),
      hidden: q && !s.name.toLowerCase().includes(q) && s.code.toLowerCase() !== q,
    })), { onChange: (d) => actions.clickRegion(d.value, true, SOURCE) });

    setButton(region, regionLabel(f, data) || "All US", f.states.length > 0);
  }

  function renderPeriod({ state, select }) {
    const range = state.filters.dateRange;
    const rows = select(["dateRange"]);
    renderOptions(presetSection, PRESETS.map((p) => ({
      ...p,
      count: p.range ? rows.filter((d) => d.date >= p.range[0] && d.date < p.range[1]).length : rows.length,
      checked: sameRange(range, p.range),
    })), {
      type: "radio", name: "fb-period",
      onChange: (d) => (d.range ? actions.setDateRange(d.range, SOURCE) : actions.clearFilter("dateRange", SOURCE)),
    });
    const y0 = range ? range[0].getUTCFullYear() : firstYear;
    const y1 = range ? new Date(range[1] - 1).getUTCFullYear() : lastYear;
    fromSel.property("value", y0);
    toSel.property("value", y1);
    // Breaches in the chosen from-to years (whole years), with the other filters applied.
    const [ya, yb] = [Math.min(y0, y1), Math.max(y0, y1)];
    const [start, end] = yearRange(ya, yb);
    const n = rows.filter((d) => d.date >= start && d.date < end).length;
    customCount.text(fmtInt(n)).attr("title", `${fmtInt(n)} breaches in ${ya === yb ? ya : `${ya}–${yb}`} with your other filters`);
    setButton(period, range ? dateRangeLabel(range) : "All years", !!range);
  }

  function renderList(c, list, key, values, counts) {
    const current = last.state.filters[key];
    renderOptions(list, values.map((v) => ({
      value: v, label: v, count: counts.get(v) ?? 0, checked: current.includes(v),
    })), { onChange: (d) => actions.clickValue(key, d.value, true, SOURCE) });
    setButton(c, listValue(current), current.length > 0);
  }

  function renderVendor({ state, select }) {
    const rows = select(["vendor"]);
    const nVendor = rows.filter((d) => d.vendor).length;
    const counts = { all: rows.length, vendor: nVendor, direct: rows.length - nVendor };
    renderOptions(vendorList, VENDOR_OPTIONS.map((o) => ({
      ...o, count: counts[o.value], checked: state.filters.vendor === o.value,
    })), { type: "radio", name: "fb-vendor", onChange: (d) => actions.setVendor(d.value, SOURCE) });
    const label = { all: "All", vendor: "Vendor involved", direct: "No vendor" }[state.filters.vendor];
    setButton(vendor, label, state.filters.vendor !== "all");
  }

  function renderSize({ state, select }) {
    const rows = select(["size"]);
    const current = state.filters.size;
    const picks = [{ label: "Any size", range: null }, ...SIZE_QUICK_PICKS];
    pickRow.selectAll("button")
      .data(picks, (d) => d.label)
      .join((enter) => {
        const b = enter.append("button").attr("type", "button").attr("class", "fb-pick")
          .on("click", (event, d) => actions.setSize(d.range, SOURCE));
        b.append("span").attr("class", "fb-pick-label");
        b.append("span").attr("class", "fb-count");
        return b;
      })
      .classed("is-on", (d) => sameRange(current, d.range))
      .attr("aria-pressed", (d) => sameRange(current, d.range))
      .call((b) => b.select(".fb-pick-label").text((d) => d.label))
      .call((b) => b.select(".fb-count").text((d) =>
        fmtInt(d.range ? rows.filter((r) => r.people >= d.range[0] && r.people < d.range[1]).length : rows.length)));
    slider.update(rows, current);
    readout.text(current ? `${sizeLabel(current)} people` : "Any size");
    setButton(size, current ? sizeLabel(current) : "Any", !!current);
  }

  function renderPlaceholders({ state, select }) {
    const rows = select(["placeholders"]);
    const nPh = rows.filter((d) => d.placeholder).length;
    const counts = { include: rows.length, exclude: rows.length - nPh, only: nPh };
    renderOptions(phList, PH_OPTIONS.map((o) => ({
      ...o, count: counts[o.value], checked: state.filters.placeholders === o.value,
    })), { type: "radio", name: "fb-placeholders", onChange: (d) => actions.setPlaceholders(d.value, SOURCE) });
    const label = { include: "Included", exclude: "Excluded", only: "Only" }[state.filters.placeholders];
    setButton(ph, label, state.filters.placeholders !== "include");
  }

  function renderChips(state) {
    const chips = describeFilters(state.filters, data);
    chipList.selectAll("span.chip")
      .data(chips, (d) => d.key)
      .join((enter) => {
        const c = enter.append("span").attr("class", "chip");
        c.append("span").attr("class", "chip-label");
        c.append("button").attr("type", "button").attr("class", "chip-x").text("×")
          .on("click", (event, d) => actions.clearFilter(d.key, SOURCE));
        return c;
      })
      .call((c) => c.select(".chip-label").text((d) => d.label))
      .call((c) => c.select(".chip-x").attr("aria-label", (d) => `Remove filter: ${d.label}`))
      .order();
    chipRow.selectAll("button.reset")
      .data(chips.length ? [null] : [])
      .join((enter) => enter.append("button").attr("type", "button").attr("class", "reset").text("Reset all")
        .on("click", () => actions.resetFilters(SOURCE)));
    chipRow.selectAll("span.no-filters")
      .data(chips.length ? [] : [null])
      .join("span").attr("class", "no-filters").text("No filters: showing every breach reported to HHS.");
  }

  return {
    update({ state, select }) {
      last = { state, select };
      renderRegion(last);
      renderPeriod(last);
      renderList(entity, entityList, "entityTypes", ENTITY_TYPES, countBy(select(["entityTypes"]), "entityType"));
      renderList(btype, btypeList, "breachTypes", BREACH_TYPES, countLists(select(["breachTypes"]), "breachTypes"));
      renderList(loc, locList, "locations", LOCATIONS, countLists(select(["locations"]), "locations"));
      renderVendor(last);
      renderSize(last);
      renderPlaceholders(last);
      renderChips(state);
    },
  };
}

// ---------- Size slider: log-scale histogram with a brush ----------

const SIZE_MIN = 500;      // HHS only lists breaches of 500+ people
const SIZE_MAX = 2e8;      // just above the largest breach (Change Healthcare, 192.7M)
const NICE = [500];
for (let e = 3; e <= 8; e++) for (const m of [1, 2, 5]) if (m * 10 ** e <= SIZE_MAX) NICE.push(m * 10 ** e);

const snapNice = (v) => NICE.reduce((best, n) =>
  (Math.abs(Math.log10(n) - Math.log10(v)) < Math.abs(Math.log10(best) - Math.log10(v)) ? n : best));

function buildSizeSlider(container, { onBrush, onCommit }) {
  const W = 310;
  const H = 44;          // histogram height
  const margin = { top: 4, right: 10, bottom: 22, left: 10 };
  const x = d3.scaleLog().domain([SIZE_MIN, SIZE_MAX]).range([0, W]).clamp(true);
  const svg = container.append("svg")
    .attr("width", W + margin.left + margin.right).attr("height", H + margin.top + margin.bottom)
    .attr("role", "img").attr("aria-label", "Breaches by number of people affected, log scale");
  const g = svg.append("g").attr("transform", `translate(${margin.left},${margin.top})`);
  const bars = g.append("g").attr("class", "fb-hist");
  g.append("g").attr("class", "fb-axis").attr("transform", `translate(0,${H + 2})`)
    .call(d3.axisBottom(x).tickValues([1e3, 1e4, 1e5, 1e6, 1e7, 1e8])
      .tickFormat((d) => d3.format("~s")(d)).tickSize(3))
    .call((a) => a.select(".domain").remove());

  const thresholds = d3.range(Math.log10(SIZE_MIN) + 0.2, Math.log10(SIZE_MAX), 0.2);
  const bin = d3.bin().domain([Math.log10(SIZE_MIN), Math.log10(SIZE_MAX)])
    .thresholds(thresholds).value((d) => Math.log10(Math.max(d.people, SIZE_MIN)));

  let range = null; // current [min, max) shown, for bar coloring

  // Convert pixels to a snapped [min, max); 0 and Infinity mean open-ended.
  function toRange([s0, s1]) {
    let lo = snapNice(x.invert(s0));
    let hi = snapNice(x.invert(s1));
    if (hi <= lo) hi = NICE[Math.min(NICE.indexOf(lo) + 1, NICE.length - 1)];
    if (hi <= lo) lo = NICE[NICE.length - 2];
    const min = lo <= SIZE_MIN ? 0 : lo;
    const max = hi >= SIZE_MAX ? Infinity : hi;
    return min === 0 && max === Infinity ? null : [min, max];
  }

  // A bar counts as inside the range when its middle is.
  const inRange = (b) => {
    if (!range) return true;
    const mid = 10 ** ((b.x0 + b.x1) / 2);
    return mid >= range[0] && mid < range[1];
  };
  const colorBars = () => bars.selectAll("rect").classed("is-out", (b) => !inRange(b));

  const brush = d3.brushX().extent([[0, 0], [W, H]])
    .on("brush", (event) => {
      if (!event.sourceEvent || !event.selection) return;
      range = toRange(event.selection);
      colorBars();
      onBrush(range);
    })
    .on("end", (event) => {
      if (!event.sourceEvent) return;           // ignore our own brush.move calls
      onCommit(event.selection ? toRange(event.selection) : null);
    });
  const brushG = g.append("g").attr("class", "fb-brush").call(brush);

  return {
    update(rows, current) {
      const bins = bin(rows);
      const y = d3.scaleLinear().domain([0, d3.max(bins, (b) => b.length) || 1]).range([0, H]);
      bars.selectAll("rect").data(bins).join("rect")
        .attr("x", (b) => x(10 ** b.x0) + 0.5)
        .attr("width", (b) => Math.max(1, x(10 ** b.x1) - x(10 ** b.x0) - 1))
        .attr("y", (b) => H - (b.length ? Math.max(1, y(b.length)) : 0))
        .attr("height", (b) => (b.length ? Math.max(1, y(b.length)) : 0))
        .attr("rx", 1);
      range = current;
      colorBars();
      brushG.call(brush.move, current
        ? [x(Math.max(current[0], SIZE_MIN)), x(Math.min(current[1], SIZE_MAX))]
        : null);
    },
  };
}
