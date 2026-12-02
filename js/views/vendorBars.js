// F. Vendor vs. direct
//
// Shows:  two aligned 100% bars, share of breaches and share of people affected,
//         each split into vendor-involved (orange) and direct (blue).
// Reads:  filtered breaches (excluding the vendor filter, so both segments stay visible).
// Writes: filters.vendor (click a segment).
// Tasks:  U1T2, U2T2.

import { setupPanel, renderPlaceholder } from "./_panel.js";

export function create(el, ctx) {
  const body = setupPanel(el, "F. Vendor vs. direct");
  return {
    update({ filtered, select }) {
      renderPlaceholder(body, select(["vendor"]), [
        "Bar 1: share of breaches, vendor vs. direct",
        "Bar 2: share of people affected, vendor vs. direct",
        "Click a segment to filter",
      ], "vendor");
    },
  };
}
