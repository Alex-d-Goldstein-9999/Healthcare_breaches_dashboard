// Every way a view can change the shared state. Views get these as ctx.actions.
//
// Click rules (same for states, heatmap rows, entity/breach types):
//   click          -> select only that value
//   click it again -> clear (when it's the only one selected)
//   shift/ctrl/cmd -> add or remove that value, keeping the rest
// Pass additive = isAdditive(event) from the click handler.

import { emptyFilters } from "./state.js";
import { yearRange } from "./filters.js";

export const isAdditive = (event) => !!(event && (event.shiftKey || event.metaKey || event.ctrlKey));

export function clickToggle(list, value, additive) {
  if (additive) return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  return list.length === 1 && list[0] === value ? [] : [value];
}

const LIST_KEYS = ["entityTypes", "breachTypes", "locations"];

export function createActions(store) {
  const update = (recipe, source) => store.update(recipe, source);

  return {
    // ---- Region (C map and bars, A dropdown) ----
    clickRegion(code, additive = false, source = "tileMap") {
      update((s) => { s.filters.region.states = clickToggle(s.filters.region.states, code, additive); }, source);
    },
    setRegion(codes, source = "filterBar") {
      update((s) => { s.filters.region.states = [...codes]; }, source);
    },
    setWithNeighbors(on, source = "filterBar") {
      update((s) => { s.filters.region.withNeighbors = !!on; }, source);
    },

    // ---- Period (B brush, A year dropdowns) ----
    // range: [start, end) Dates already snapped with snapRange(), or null to clear.
    setDateRange(range, source = "timeline") {
      update((s) => { s.filters.dateRange = range ? [new Date(range[0]), new Date(range[1])] : null; }, source);
    },
    setYears(firstYear, lastYear, source = "filterBar") {
      update((s) => { s.filters.dateRange = yearRange(firstYear, lastYear); }, source);
    },

    // ---- Entity types, breach types, storage locations (A dropdowns, D rows) ----
    clickValue(key, value, additive = false, source = "unknown") {
      if (!LIST_KEYS.includes(key)) throw new Error(`clickValue: unknown list filter "${key}"`);
      update((s) => { s.filters[key] = clickToggle(s.filters[key], value, additive); }, source);
    },
    setValues(key, values, source = "filterBar") {
      if (!LIST_KEYS.includes(key)) throw new Error(`setValues: unknown list filter "${key}"`);
      update((s) => { s.filters[key] = [...values]; }, source);
    },

    // ---- Vendor (F segments, A dropdown) ----
    // Clicking the active segment again goes back to "all".
    clickVendor(value, source = "vendorBars") {
      update((s) => { s.filters.vendor = s.filters.vendor === value ? "all" : value; }, source);
    },
    setVendor(value, source = "filterBar") {
      update((s) => { s.filters.vendor = value; }, source);
    },

    // ---- Size (E brush, A slider and quick-picks) ----
    setSize(range, source = "sizePanel") {
      update((s) => { s.filters.size = range ? [range[0], range[1]] : null; }, source);
    },

    // ---- Placeholders (A) ----
    setPlaceholders(mode, source = "filterBar") {
      update((s) => { s.filters.placeholders = mode; }, source);
    },

    // ---- Clearing ----
    clearFilter(key, source = "filterBar") {
      update((s) => { s.filters[key] = emptyFilters()[key]; }, source);
    },
    resetFilters(source = "filterBar") {
      update((s) => { s.filters = emptyFilters(); }, source);
    },

    // ---- Display settings and the detail card ----
    setDisplay(key, value, source = "unknown") {
      update((s) => { s.display[key] = value; }, source);
    },
    // Marked breaches: clicking one adds it, clicking it again removes it.
    toggleBreach(id, source = "unknown") {
      update((s) => {
        s.selectedBreaches = s.selectedBreaches.includes(id)
          ? s.selectedBreaches.filter((x) => x !== id) : [...s.selectedBreaches, id];
      }, source);
    },
    clearBreaches(source = "unknown") {
      update((s) => { s.selectedBreaches = []; }, source);
    },
  };
}
