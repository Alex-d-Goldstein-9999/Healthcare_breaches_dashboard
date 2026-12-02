// E. Breach size: Distribution and Concentration tabs
//
// Shows:  Distribution: one dot per breach on a log x-axis of people affected,
//           one row per entity type, color = vendor vs. direct, hollow ring = placeholder;
//           jittered + translucent when there are many dots, beeswarm when few.
//         Concentration: cumulative % of people affected vs. % of breaches (largest first),
//           annotated "top 1% of breaches -> X% of people".
// Reads:  filtered breaches (excluding the size filter, so the brush can be adjusted).
// Writes: filters.size (brush along the axis); display.sizeTab; selectedBreach (click a dot).
// Tasks:  U1T4, U2T2, U2T3.

import { setupPanel, renderPlaceholder } from "./_panel.js";

export function create(el, ctx) {
  const body = setupPanel(el, "E. Breach size");
  return {
    update({ filtered, select }) {
      renderPlaceholder(body, select(["size"]), [
        "Distribution tab: dots on a log axis, a row per entity type, vendor colors",
        "Concentration tab: cumulative share curve with a top-1% annotation",
        "Brush along the axis to set a size range; click a dot for its detail card",
      ], "size");
    },
  };
}
