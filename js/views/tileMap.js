// C. State comparison: tile grid map + ranked bars
//
// Shows:  one equal square per state at (tileRow, tileCol) from data.states,
//         shaded light-to-dark by display.mapMeasure (default breaches per million residents);
//         bars ranking the states by the same measure.
//         Selected state(s): bold outline; their neighbors: dashed outline.
// Reads:  filtered breaches (excluding the region filter, so every state stays visible),
//         data.states (population, tile position, neighbors), state.filters.region.
// Writes: filters.region (click a tile or bar; "state + neighbors" adds the neighbors);
//         display.mapMeasure.
// Caption: "Counted by the reporting organization's state, not where patients live."
// Tasks:  U3T1, U3T3; picks the region for User 1.

import { setupPanel, renderPlaceholder } from "./_panel.js";

export function create(el, ctx) {
  const body = setupPanel(el, "C. States", "per million residents");
  return {
    update({ filtered, select }) {
      renderPlaceholder(body, select(["region"]), [
        "Tile grid from states.csv (tile_row, tile_col), sequential blue",
        "Ranked bars beside it; selected state bold, neighbors dashed",
        "Toggle: per million / raw count / people affected per resident",
        "Click a state to filter; 'state + neighbors' uses states.csv neighbors",
      ], "region");
    },
  };
}
