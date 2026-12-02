// Entry point: load data, create the shared store, build every view,
// and re-render all views whenever the state changes.

import { loadData } from "./data.js";
import { createStore, createHover, initialState } from "./state.js";
import { createActions } from "./actions.js";
import { createSelector } from "./filters.js";

import * as filterBar from "./views/filterBar.js";
import * as summaryStrip from "./views/summaryStrip.js";
import * as timeline from "./views/timeline.js";
import * as tileMap from "./views/tileMap.js";
import * as heatmap from "./views/heatmap.js";
import * as sizePanel from "./views/sizePanel.js";
import * as vendorBars from "./views/vendorBars.js";
import * as detailTable from "./views/detailTable.js";

// [module, container id]. Each module exports create(el, ctx) returning
//   { update({ state, filtered, select }), highlight?(hover) }
// ctx = { data, store, actions, hover }
//   filtered        every filter applied
//   select(except)  every filter but the ones named, e.g. select(["region"])
//   highlight       optional; called on hover changes only, without re-filtering
const VIEWS = [
  [filterBar, "filter-bar"],
  [summaryStrip, "summary-strip"],
  [timeline, "timeline"],
  [tileMap, "tile-map"],
  [heatmap, "heatmap"],
  [sizePanel, "size-panel"],
  [vendorBars, "vendor-bars"],
  [detailTable, "detail-table"],
];

async function main() {
  const status = document.getElementById("status");
  if (!window.d3) throw new Error("D3 did not load. Check that js/lib/d3.v7.9.0.min.js exists.");

  const data = await loadData();
  const store = createStore(initialState());
  const hover = createHover();
  const actions = createActions(store);
  const ctx = { data, store, actions, hover };

  const views = VIEWS.map(([mod, id]) => mod.create(document.getElementById(id), ctx));

  function render(state) {
    const select = createSelector(data, state.filters);
    const filtered = select();
    for (const view of views) view.update({ state, filtered, select });
  }

  store.subscribe(render);
  hover.subscribe((h) => {
    for (const view of views) view.highlight?.(h);
  });
  render(store.get());

  status.hidden = true;
  document.querySelector(".dashboard").hidden = false;

  // For the browser console: dashboard.store.get(), dashboard.actions.clickRegion("RI"), ...
  window.dashboard = { data, store, actions, hover };
  console.info(`Loaded ${data.breaches.length} breaches and ${data.states.length} states.`);
}

main().catch((err) => {
  console.error(err);
  const status = document.getElementById("status");
  status.classList.add("error");
  const viaFile = location.protocol === "file:";
  status.textContent = viaFile
    ? "The dashboard has to be opened through a local server, not by double-clicking index.html. See README.md."
    : `Could not start the dashboard: ${err.message}`;
});
