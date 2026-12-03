// Shared state for the whole dashboard, plus the separate hover channel.
//
// Rules:
//   - Views never talk to each other. They read the state they're given and change it
//     through ctx.actions (js/actions.js), which call store.update().
//   - Every update notifies main.js, which re-filters once and calls update() on every view.
//   - Hover does NOT go through the store: it would re-filter and redraw everything on every
//     mouse move. It has its own channel (createHover below), and views only restyle marks.

// Filters change WHICH breaches are in the selection. Each one has an "empty" value meaning
// "no filter"; clearFilter() and Reset put that value back.
export function emptyFilters() {
  return {
    // States the user picked. With withNeighbors, their land neighbors (states.csv) are
    // included too. Empty = all US, which is also the only case that keeps the 23 breaches
    // with no state (Puerto Rico before it had a code, Guam, USVI).
    region: { states: [], withNeighbors: false },
    // [start, end) as UTC Dates, always on whole-year or whole-quarter boundaries
    // (see snapRange in filters.js). null = all dates.
    dateRange: null,
    entityTypes: [],          // any of these; [] = all
    breachTypes: [],          // breach lists ANY of these; [] = all
    locations: [],            // breach lists ANY of these storage locations; [] = all
    vendor: "all",            // "all" | "vendor" | "direct"
    size: null,               // [min, max) people affected; max may be Infinity; null = any
    placeholders: "include",  // "include" | "exclude" | "only"
  };
}

export function initialState() {
  return {
    filters: emptyFilters(),
    // Display settings change HOW a view draws, never which breaches count.
    display: {
      timeUnit: "year",                  // "year" | "quarter"       (B: all panels, brush snapping)
      sizeMode: "mix",                   // "mix" | "total"          (B: panel 2)
      shareType: "Hacking/IT Incident",  // breach type tracked      (B: panel 3)
      shareSmooth: "auto",               // "auto" | "raw" | "rolling" (B: panel 3)
                                         //   auto = 3-yr rolling when a region is picked
      mapMeasure: "count",               // "count" | "perMillion" | "people" | "peoplePerResident" (C)
      sizeTab: "distribution",           // "distribution" | "concentration" (E)
      tableSort: { key: "name", dir: "asc" },     // (G) organization A–Z
    },
    selectedBreaches: [],                // ids of breaches the user marked (dots in E, rows in G)
  };
}

export function createStore(initial) {
  let state = initial;
  const listeners = new Set();

  return {
    get() {
      return state;
    },
    // Usage: store.update((s) => { s.filters.vendor = "vendor"; }, "vendorBars")
    // The recipe edits a copy; listeners receive the new state and the source name.
    // Views should normally use ctx.actions instead of calling this directly.
    update(recipe, source = "unknown") {
      const draft = structuredClone(state);
      recipe(draft);
      state = draft;
      for (const fn of listeners) fn(state, source);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

// Hover channel. A hover is { source, label, test } where test(breach) -> true for the
// breaches the hovered mark stands for. Examples:
//   hovering Rhode Island:        { source: "tileMap", label: "Rhode Island", test: (d) => d.state === "RI" }
//   hovering the 2021 bar:        { source: "timeline", label: "2021", test: (d) => d.year === 2021 }
//   hovering a table row:         { source: "detailTable", label: d.name, test: (b) => b.id === d.id }
// Each view may implement highlight(hover) to restyle its own marks (hover is null on leave).
export function createHover() {
  let current = null;
  const listeners = new Set();
  const emit = () => { for (const fn of listeners) fn(current); };

  return {
    get() {
      return current;
    },
    set(hover) {
      current = hover;
      emit();
    },
    // Pass the source so a view only clears its own hover.
    clear(source) {
      if (current && (source === undefined || current.source === source)) {
        current = null;
        emit();
      }
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
