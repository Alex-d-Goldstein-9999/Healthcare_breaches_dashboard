// A. Filter bar
//
// Shows:  dropdowns for region (incl. "+ neighbors"), years, entity type, breach type,
//         vendor, size (with quick-picks) and placeholders;
//         one removable chip per active filter; a Reset link.
// Reads:  state.filters, data.states (region list).
// Writes: every filter, through ctx.actions (setRegion, setWithNeighbors, setYears,
//         setValues, setVendor, setSize, setPlaceholders, clearFilter, resetFilters).
// Tasks:  all; size quick-pick for U1T4, placeholders "only" for U2T4.
//
// Built so far: chips and Reset. Still to do: the dropdowns.

import { setupPanel, renderPlaceholder } from "./_panel.js";
import { describeFilters } from "../filters.js";

const d3 = window.d3;

export function create(el, { data, actions }) {
  const body = setupPanel(el, "A. Filters");
  const chipRow = d3.select(body).append("div").attr("class", "chip-row");
  const chipList = chipRow.append("span").attr("class", "chip-row");  // chips, in filter order
  const todo = d3.select(body).append("div").node();

  return {
    update({ state, filtered }) {
      const chips = describeFilters(state.filters, data);

      chipList.selectAll("span.chip")
        .data(chips, (d) => d.key)
        .join((enter) => {
          const c = enter.append("span").attr("class", "chip");
          c.append("span").attr("class", "chip-label");
          c.append("button").attr("type", "button").attr("class", "chip-x").text("×")
            .on("click", (event, d) => actions.clearFilter(d.key));
          return c;
        })
        .call((c) => c.select(".chip-label").text((d) => d.label))
        .call((c) => c.select(".chip-x").attr("aria-label", (d) => `Remove filter: ${d.label}`))
        .order();

      chipRow.selectAll("button.reset")
        .data(chips.length ? [null] : [])
        .join((enter) => enter.append("button").attr("type", "button").attr("class", "reset").text("Reset")
          .on("click", () => actions.resetFilters()));

      chipRow.selectAll("span.no-filters")
        .data(chips.length ? [] : [null])
        .join("span").attr("class", "no-filters").text("No filters: showing every breach in the US.");

      renderPlaceholder(todo, filtered, [
        "Dropdowns: Region (+ neighbors), Years, Entity type, Breach type, Vendor, Size, Placeholders",
        "Size quick-picks: Under 100k, 100k–1M, 1M+",
        "Until then, try the browser console: dashboard.actions.clickRegion(\"RI\")",
      ]);
    },
  };
}
