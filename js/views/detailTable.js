// G. Detail table + detail card
//
// Shows:  one row per breach in the selection: organization, state, entity type, date,
//         people affected, breach type, locations, vendor, placeholder badge.
//         Clicking a row opens a detail card with OCR's summary (breach.description);
//         breaches still under investigation show "No OCR summary yet".
// Reads:  filtered breaches; state.display.tableSort; state.selectedBreaches.
// Writes: display.tableSort (click a header); selectedBreaches (click a row); hover (row hover).
// Extras: CSV export of the current rows.
// Tasks:  U1T4, U2T4, U3T3.

import { setupPanel, renderPlaceholder } from "./_panel.js";

export function create(el, ctx) {
  const body = setupPanel(el, "G. Detail table");
  return {
    update({ filtered, select }) {
      renderPlaceholder(body, filtered, [
        "Sortable table of the current selection (default: people affected, largest first)",
        "Click a row: detail card with OCR's summary (archived cases only)",
        "Hover a row: highlight that breach in the other views",
        "Export current rows to CSV",
      ]);
    },
  };
}
