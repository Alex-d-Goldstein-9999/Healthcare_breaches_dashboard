// B. Breaches over time (three panels on one shared time axis)
//
// Shows:  1. bars: breaches per year/quarter, placeholder counts hatched
//         2. size mix: 100% stacked bars by size class (darkest = 1M+ at the base),
//            toggle to total people affected
//         3. lines: share of breaches that are display.shareType,
//            selection (solid) vs. US (dashed); rolling 3-year for a single state
// Reads:  select(["dateRange"]) for the bars and the solid line;
//         select(["dateRange", "region"]) for the US dashed line; state.display.
// Writes: filters.dateRange via actions.setDateRange(snapRange(extent, display.timeUnit));
//         display.timeUnit, display.sizeMode, display.shareType.
// Notes:  ignores its own period filter, so every year stays drawn and the brush can be
//         adjusted; years outside the brush are greyed. Mark the first and last years as
//         partial (data.meta.partialYears).
// Tasks:  U1T3, U2T1, U2T4, U3T2.

import { setupPanel, renderPlaceholder } from "./_panel.js";

export function create(el, ctx) {
  const body = setupPanel(el, "B. Breaches over time");
  return {
    update({ filtered, select }) {
      renderPlaceholder(body, select(["dateRange"]), [
        "Panel 1: breaches per period, placeholder counts hatched; brush to set years",
        "Panel 2: size mix (Under 10k, 10k–100k, 100k–1M, 1M+) or total people affected",
        "Panel 3: share of the chosen breach type, selection vs. US",
        "Toggles: Year/Quarter, Size mix/Total; breach-type dropdown for panel 3",
      ], "period");
    },
  };
}
