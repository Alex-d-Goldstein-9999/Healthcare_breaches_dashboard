// Turns state.filters into the current selection of breaches.
//
// How filters combine:
//   - Different filters must all hold (region AND period AND vendor ...).
//   - Several values inside one filter mean any of them (Email OR Network Server).
//   - breachTypes and locations hold lists; a breach matches if it lists ANY selected value.
//   - Breaches with no state are kept only when no region is selected.
//
// "Views ignore their own filter": main.js gives every view select(except), e.g.
//   select()                         everything filtered (summary strip, table)
//   select(["region"])               all filters but region (map; also the "US" baseline)
//   select(["dateRange"])            all filters but the period (timeline)
//   select(["dateRange", "region"])  US baseline for the timeline's dashed line

import { SIZE_QUICK_PICKS, CENSUS_REGIONS } from "./constants.js";

const d3 = window.d3;

// ---------- Region ----------

// picked = states the user chose; neighbors = their neighbors (only with withNeighbors),
// minus anything already picked; all = picked + neighbors.
export function regionSets(region, stateByCode) {
  const picked = new Set(region.states);
  const neighbors = new Set();
  if (region.withNeighbors) {
    for (const code of picked) {
      for (const n of stateByCode.get(code)?.neighbors ?? []) if (!picked.has(n)) neighbors.add(n);
    }
  }
  return { picked, neighbors, all: new Set([...picked, ...neighbors]) };
}

// ---------- Periods ----------

export const quarterInterval = d3.utcMonth.every(3); // Jan, Apr, Jul, Oct

const intervalFor = (unit) => (unit === "quarter" ? quarterInterval : d3.utcYear);

// Whole years firstYear..lastYear inclusive, as [start, end).
export function yearRange(firstYear, lastYear) {
  return [new Date(Date.UTC(firstYear, 0, 1)), new Date(Date.UTC(lastYear + 1, 0, 1))];
}

// Snaps a raw brush extent [Date, Date] to whole years or quarters ("year" | "quarter"),
// outward: every bar the brush touches is included (start goes back to the start of its
// bar, end goes forward to the end of its bar). A one-hour tolerance keeps an edge that
// already sits on a boundary from creeping into the neighboring bar.
const SNAP_TOLERANCE = 3600e3;
export function snapRange([a, b], unit) {
  const interval = intervalFor(unit);
  const start = interval.floor(new Date(+a + SNAP_TOLERANCE));
  let end = interval.ceil(new Date(+b - SNAP_TOLERANCE));
  if (end <= start) end = interval.offset(start, 1);
  return [start, end];
}

const isYearStart = (d) => d.getUTCMonth() === 0 && d.getUTCDate() === 1;
const quarterLabel = (d) => `${d.getUTCFullYear()} Q${Math.floor(d.getUTCMonth() / 3) + 1}`;

// "2021–2025", "2023", "2024 Q3 – 2025 Q2", "2025 Q1".
export function dateRangeLabel([start, end]) {
  const last = new Date(end.getTime() - 1); // last moment inside the range
  if (isYearStart(start) && isYearStart(end)) {
    const y0 = start.getUTCFullYear();
    const y1 = last.getUTCFullYear();
    return y0 === y1 ? `${y0}` : `${y0}–${y1}`;
  }
  const q0 = quarterLabel(start);
  const q1 = quarterLabel(last);
  return q0 === q1 ? q0 : `${q0} – ${q1}`;
}

// ---------- Filtering ----------

// One test per active filter, skipping the keys in `except`.
function buildTests(filters, stateByCode, except) {
  const skip = new Set(except);
  const tests = [];
  const f = filters;

  if (!skip.has("region") && f.region.states.length) {
    const { all } = regionSets(f.region, stateByCode);
    tests.push((d) => d.state !== null && all.has(d.state));
  }
  if (!skip.has("dateRange") && f.dateRange) {
    const [start, end] = f.dateRange;
    tests.push((d) => d.date >= start && d.date < end);
  }
  if (!skip.has("entityTypes") && f.entityTypes.length) {
    const set = new Set(f.entityTypes);
    tests.push((d) => set.has(d.entityType));
  }
  if (!skip.has("breachTypes") && f.breachTypes.length) {
    const set = new Set(f.breachTypes);
    tests.push((d) => d.breachTypes.some((t) => set.has(t)));
  }
  if (!skip.has("locations") && f.locations.length) {
    const set = new Set(f.locations);
    tests.push((d) => d.locations.some((t) => set.has(t)));
  }
  if (!skip.has("vendor") && f.vendor !== "all") {
    const want = f.vendor === "vendor";
    tests.push((d) => d.vendor === want);
  }
  if (!skip.has("size") && f.size) {
    const [min, max] = f.size;
    tests.push((d) => d.people >= min && d.people < max);
  }
  if (!skip.has("placeholders") && f.placeholders !== "include") {
    const want = f.placeholders === "only";
    tests.push((d) => d.placeholder === want);
  }
  return tests;
}

export function applyFilters(data, filters, { except = [] } = {}) {
  const tests = buildTests(filters, data.stateByCode, except);
  if (!tests.length) return data.breaches;
  return data.breaches.filter((d) => tests.every((t) => t(d)));
}

// select(except) with results cached for one render, so views that ask for the same
// thing (map and US baseline both use ["region"]) share one pass over the data.
export function createSelector(data, filters) {
  const cache = new Map();
  return function select(except = []) {
    const key = [...except].sort().join("|");
    if (!cache.has(key)) cache.set(key, applyFilters(data, filters, { except }));
    return cache.get(key);
  };
}

// ---------- Chips ----------

const fmtSize = (n) => d3.format("~s")(n).replace("G", "B");

export function sizeLabel([min, max]) {
  const pick = SIZE_QUICK_PICKS.find((p) => p.range[0] === min && p.range[1] === max);
  if (pick) return pick.label;
  if (max === Infinity) return `${fmtSize(min)}+`;
  if (min <= 0) return `Under ${fmtSize(max)}`;
  return `${fmtSize(min)}–${fmtSize(max)}`;
}

function listLabel(values, noun) {
  return values.length <= 2 ? values.join(" or ") : `${values.length} ${noun}`;
}

// "Rhode Island", "RI, CT", "Northeast", "Northeast, West", "Northeast + NY"... "12 states".
// "" when no state is picked.
export function regionLabel(region, data) {
  const codes = region.states;
  if (!codes.length) return "";
  let names;
  const picked = new Set(codes);
  const whole = CENSUS_REGIONS.filter((r) => r.states.every((s) => picked.has(s)));
  const covered = new Set(whole.flatMap((r) => r.states));
  const rest = codes.filter((c) => !covered.has(c));
  if (codes.length === 1) names = data.stateByCode.get(codes[0])?.name ?? codes[0];
  else if (whole.length && rest.length === 0) names = whole.map((r) => r.name).join(", ");
  else if (whole.length && rest.length <= 2) names = `${whole.map((r) => r.name).join(", ")} + ${rest.join(", ")}`;
  else names = codes.length <= 3 ? codes.join(", ") : `${codes.length} states`;
  return region.withNeighbors ? `${names} + neighbors` : names;
}

// One chip per active filter: [{ key, label }]. key is what clearFilter(key) takes.
export function describeFilters(filters, data) {
  const f = filters;
  const chips = [];

  if (f.region.states.length) chips.push({ key: "region", label: regionLabel(f.region, data) });
  if (f.dateRange) chips.push({ key: "dateRange", label: dateRangeLabel(f.dateRange) });
  if (f.entityTypes.length) chips.push({ key: "entityTypes", label: listLabel(f.entityTypes, "entity types") });
  if (f.breachTypes.length) chips.push({ key: "breachTypes", label: listLabel(f.breachTypes, "breach types") });
  if (f.locations.length) chips.push({ key: "locations", label: listLabel(f.locations, "storage locations") });
  if (f.vendor !== "all") {
    chips.push({ key: "vendor", label: f.vendor === "vendor" ? "Vendor involved" : "No vendor involved" });
  }
  if (f.size) chips.push({ key: "size", label: `${sizeLabel(f.size)} people` });
  if (f.placeholders !== "include") {
    chips.push({ key: "placeholders", label: f.placeholders === "only" ? "Potential placeholders only" : "Potential placeholders excluded" });
  }
  return chips;
}
