// D. Storage locations by year (heatmap)
//
// Shows:  rows = storage locations (LOCATIONS in constants.js), columns = years;
//         cell color = share of that year's breaches listing the location;
//         sorted margin bars = share across the selected years.
//         Legend note: a column can add up to more than 100% (multi-valued field).
// Reads:  filtered breaches (excluding the location filter, so every row stays visible).
// Writes: filters.locations (click a row label).
// Tasks:  U1T1.

import { setupPanel, renderPlaceholder } from "./_panel.js";

export function create(el, ctx) {
  const body = setupPanel(el, "D. Storage locations by year");
  return {
    update({ filtered, select }) {
      renderPlaceholder(body, select(["locations"]), [
        "Location × year grid colored by share of that year's breaches",
        "Sorted margin bars for the overall share",
        "Hover a cell for count and share; click a row to filter",
      ], "storage location");
    },
  };
}
