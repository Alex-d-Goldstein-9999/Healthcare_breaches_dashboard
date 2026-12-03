// G. Breaches (detail table)
//
// Shows:  one row per breach that passes every filter: organization ("open" badge while
//         HHS is still investigating), state, entity type, date reported, people affected
//         ("potential placeholder" badge for 500/501), breach type, location, vendor.
//         Sorted by people affected (largest first) until a header is clicked.
//         The caret at the left of a row opens it in place: status, full breach type and
//         location lists, and OCR's summary ("No OCR summary yet" while under investigation).
//         Rows are added 100 at a time as you scroll, so long lists stay quick.
//         Search box (header): narrows the rows to organizations whose name contains the
//         text. It only affects this table, not the shared filters.
// Reads:  filtered (every filter applied); display.tableSort; selectedBreaches.
// Writes: display.tableSort (click a header; click again to flip the order);
//         selectedBreaches (click a row to mark it, again to unmark; same marks as E's
//         dots, shown here as a blue row); hover (row hover -> E rings that breach's dot).
//         Marking a dot in E highlights its row and scrolls this table to it (the page
//         itself doesn't move); it doesn't open the row.
// Extras: Export CSV downloads the rows shown (filters + search), in the current order,
//         with every column plus OCR's summary.
// Tasks:  U1T4, U2T4, U3T3.

import { setupPanel, fmtInt } from "./_panel.js";
import { regionLabel, dateRangeLabel } from "../filters.js";

const d3 = window.d3;

const CHUNK = 100;           // rows added per scroll step
const SEARCH_DELAY = 120;    // ms

const ENTITY = {
  "Healthcare Provider": "Provider",
  "Health Plan": "Health plan",
  "Business Associate": "Business associate",
  "Healthcare Clearinghouse": "Clearinghouse",
};
const TYPE = {
  "Hacking/IT Incident": "Hacking/IT",
  "Unauthorized Access/Disclosure": "Unauthorized access",
  "Theft": "Theft",
  "Loss": "Loss",
  "Improper Disposal": "Improper disposal",
  "Other": "Other",
  "Unknown": "Unknown",
};
const LOCATION = {
  "Network Server": "Network server",
  "Email": "Email",
  "Paper/Films": "Paper/films",
  "Electronic Medical Record": "Medical record (EMR)",
  "Laptop": "Laptop",
  "Desktop Computer": "Desktop computer",
  "Other Portable Electronic Device": "Other portable device",
  "Other": "Other",
};
const short = (map, list) => list.map((v) => map[v] ?? v).join(", ");
const fmtDate = d3.utcFormat("%b %-d, %Y");
const fmtISO = d3.utcFormat("%Y-%m-%d");

// Sortable columns. `first` is the order a header sorts in on its first click.
const COLS = [
  { key: "name", label: "Organization", first: "asc", value: (d) => d.name.toLowerCase() },
  { key: "state", label: "State", first: "asc", width: 60, value: (d) => d.state },
  { key: "entity", label: "Entity", first: "asc", width: 140, value: (d) => ENTITY[d.entityType] ?? d.entityType },
  { key: "date", label: "Reported", first: "desc", width: 112, value: (d) => +d.date },
  { key: "people", label: "People affected", first: "desc", width: 200, num: true, value: (d) => d.people },
  { key: "type", label: "Breach type", first: "asc", width: 180, value: (d) => short(TYPE, d.breachTypes) },
  { key: "loc", label: "Location", first: "asc", width: 190, value: (d) => short(LOCATION, d.locations) },
  { key: "vendor", label: "Vendor", first: "asc", width: 80, value: (d) => (d.vendor ? 0 : 1) },
];
const CARET_W = 30;

export function create(el, { data, actions, hover }) {
  const SOURCE = "detailTable";
  const body = setupPanel(el, "G. Breaches");
  const header = d3.select(el).select(".panel-header").classed("dt-header", true);
  const count = header.append("span").attr("class", "panel-note");
  const tools = header.append("div").attr("class", "dt-tools");
  const search = tools.append("input").attr("type", "search").attr("class", "dt-search")
    .attr("placeholder", "Search organizations").attr("aria-label", "Search organizations in the table");
  const exportBtn = tools.append("button").attr("type", "button").attr("class", "tm-btn").text("Export CSV");

  const scroller = d3.select(body).append("div").attr("class", "dt-scroll");
  const table = scroller.append("table").attr("class", "dt-table");
  const colgroup = table.append("colgroup");
  colgroup.append("col").style("width", `${CARET_W}px`);
  colgroup.selectAll("col.c").data(COLS).join("col").attr("class", "c").style("width", (c) => (c.width ? `${c.width}px` : null));
  const headRow = table.append("thead").append("tr");
  headRow.append("th").attr("class", "dt-caret-h").attr("aria-label", "Details");
  const ths = headRow.selectAll("th.dt-sort").data(COLS).join("th")
    .attr("class", (c) => `dt-sort${c.num ? " num" : ""}`)
    .attr("tabindex", 0)
    .on("click", (event, c) => sortBy(c))
    .on("keydown", (event, c) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); sortBy(c); } });
  ths.append("span").attr("class", "lbl").text((c) => c.label);
  ths.append("span").attr("class", "arrow");
  const more = d3.select(body).append("div").attr("class", "dt-more");
  const empty = d3.select(body).append("div").attr("class", "dt-empty");

  let rows = [];               // filters + search, sorted
  let allCount = 0;            // filters only
  let shown = CHUNK;
  let listKey = "";
  let sort = { key: "people", dir: "desc" };
  let marked = new Set();
  let query = "";
  let lastState = null;
  let selfMark = false;        // the last mark change came from this table
  const expanded = new Set();  // ids of rows opened with the caret (this view only)

  function sortBy(c) {
    const dir = sort.key === c.key ? (sort.dir === "asc" ? "desc" : "asc") : c.first;
    actions.setDisplay("tableSort", { key: c.key, dir }, SOURCE);
  }

  // ----- Rows -----
  function buildRows(filtered) {
    const q = query.trim().toLowerCase();
    const list = q ? filtered.filter((d) => d.name.toLowerCase().includes(q)) : filtered.slice();
    const col = COLS.find((c) => c.key === sort.key) ?? COLS[4];
    const sign = sort.dir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      const va = col.value(a);
      const vb = col.value(b);
      // Blanks (no state) go last in either order.
      if (va == null && vb != null) return 1;
      if (vb == null && va != null) return -1;
      const c = va < vb ? -1 : va > vb ? 1 : 0;
      return sign * c || b.people - a.people || a.id - b.id;
    });
    return list;
  }

  function render() {
    const slice = rows.slice(0, shown);
    const groups = table.selectAll("tbody.dt-row").data(slice, (d) => d.id).join((e) => {
      const tb = e.append("tbody").attr("class", "dt-row");
      const tr = tb.append("tr").attr("class", "dt-main")
        .on("click", (event, d) => { selfMark = true; actions.toggleBreach(d.id, SOURCE); })
        .on("mouseenter", (event, d) => hover.set({ source: SOURCE, label: d.name, test: (b) => b.id === d.id }))
        .on("mouseleave", () => hover.clear(SOURCE));
      tr.append("td").attr("class", "dt-caret-c").append("button")
        .attr("type", "button").attr("class", "dt-caret")
        .on("click", (event, d) => { event.stopPropagation(); toggleOpen(d.id); })
        .append("svg").attr("viewBox", "0 0 10 10").attr("width", 10).attr("height", 10)
        .append("path").attr("d", "M2,3.5 L5,6.5 L8,3.5");
      const name = tr.append("td").attr("class", "dt-name").append("div").attr("class", "dt-name-in");
      name.append("span").attr("class", "nm");
      name.append("span").attr("class", "badge open").text("open")
        .attr("title", "Under investigation by HHS: details and counts can still change");
      tr.append("td").attr("class", "dt-state");
      tr.append("td").attr("class", "dt-entity");
      tr.append("td").attr("class", "dt-date");
      const ppl = tr.append("td").attr("class", "dt-people num");
      ppl.append("span").attr("class", "badge ph").text("potential placeholder")
        .attr("title", "Reports of exactly 500 or 501 people may be placeholders sent before the real count was known");
      ppl.append("span").attr("class", "n");
      tr.append("td").attr("class", "dt-type");
      tr.append("td").attr("class", "dt-loc");
      const v = tr.append("td").attr("class", "dt-vendor");
      v.append("span").attr("class", "dot");
      v.append("span").attr("class", "t");
      return tb;
    }).order();

    groups.classed("is-marked", (d) => marked.has(d.id)).classed("is-open", (d) => expanded.has(d.id));
    groups.select("button.dt-caret")
      .attr("aria-expanded", (d) => expanded.has(d.id))
      .attr("aria-label", (d) => `${expanded.has(d.id) ? "Hide" : "Show"} details for ${d.name}`);
    groups.select(".dt-name .nm").text((d) => d.name).attr("title", (d) => d.name);
    groups.select(".dt-name .badge.open").style("display", (d) => (d.status === "Under Investigation" ? null : "none"));
    groups.select("td.dt-state").text((d) => d.state ?? "—");
    groups.select("td.dt-entity").text((d) => ENTITY[d.entityType] ?? d.entityType);
    groups.select("td.dt-date").text((d) => fmtDate(d.date));
    groups.select("td.dt-people .badge.ph").style("display", (d) => (d.placeholder ? null : "none"));
    groups.select("td.dt-people .n").text((d) => fmtInt(d.people));
    groups.select("td.dt-type").text((d) => short(TYPE, d.breachTypes)).attr("title", (d) => d.breachTypes.join(", "));
    groups.select("td.dt-loc").text((d) => short(LOCATION, d.locations)).attr("title", (d) => d.locations.join(", "));
    groups.select("td.dt-vendor .dot").style("background", (d) => (d.vendor ? "#e07b39" : "#3b6fb6"));
    groups.select("td.dt-vendor .t").text((d) => (d.vendor ? "Yes" : "No"));

    // Detail row under an opened breach.
    groups.each(function (d) {
      const tb = d3.select(this);
      const open = expanded.has(d.id);
      tb.selectAll("tr.dt-detail").data(open ? [d] : []).join((e) => {
        const tr = e.append("tr").attr("class", "dt-detail");
        const td = tr.append("td").attr("colspan", COLS.length + 1);
        td.append("div").attr("class", "meta");
        td.append("div").attr("class", "lists");
        td.append("div").attr("class", "sum");
        return tr;
      }).each(function (b) {
        const td = d3.select(this).select("td");
        const status = b.status === "Under Investigation" ? "Under investigation" : "Archived (closed)";
        const parts = [status, `reported ${fmtDate(b.date)}`, b.entityType, b.vendor ? "vendor involved" : "no vendor involved"];
        if (b.state && b.stateName) parts.splice(2, 0, b.stateName);
        td.select(".meta").text(parts.join(" · "));
        td.select(".lists").text(`${fmtInt(b.people)} people${b.placeholder ? " (potential placeholder: the real count may differ)" : ""} · `
          + `Breach type: ${b.breachTypes.join(", ") || "not given"} · Location: ${b.locations.join(", ") || "not given"}`);
        const sum = td.select(".sum").classed("is-none", !b.description);
        sum.text(b.description || (b.status === "Under Investigation"
          ? "No OCR summary yet: still under investigation."
          : "No OCR summary for this report."));
      });
    });

    const left = rows.length - slice.length;
    more.style("display", left > 0 ? null : "none")
      .text(left > 0 ? `Showing ${fmtInt(slice.length)} of ${fmtInt(rows.length)}` : "");
    if (!rows.length) {
      empty.style("display", null).text(query.trim()
        ? `No organizations matching “${query.trim()}” in these filters.`
        : "No breaches match these filters.");
    } else {
      empty.style("display", "none");
    }
    scroller.style("display", rows.length ? null : "none");
  }

  function toggleOpen(id) {
    if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
    render();
  }

  // More rows as the scroll nears the bottom.
  scroller.on("scroll", () => {
    const n = scroller.node();
    if (shown < rows.length && n.scrollTop + n.clientHeight > n.scrollHeight - 240) {
      shown += CHUNK;
      render();
    }
  });
  scroller.on("mouseleave", () => hover.clear(SOURCE));

  // Bring a row into view inside the table's own scroll box (the page doesn't scroll).
  function scrollToRow(id) {
    const i = rows.findIndex((d) => d.id === id);
    if (i < 0) return;
    if (i >= shown) { shown = Math.ceil((i + 20) / CHUNK) * CHUNK; render(); }
    const tb = table.selectAll("tbody.dt-row").filter((d) => d.id === id).node();
    if (!tb) return;
    const n = scroller.node();
    const headH = table.select("thead").node().offsetHeight;
    const top = tb.offsetTop - headH;
    const bottom = tb.offsetTop + tb.offsetHeight;
    if (top < n.scrollTop || bottom > n.scrollTop + n.clientHeight) {
      n.scrollTop = Math.max(0, top - (n.clientHeight - headH) / 2 + tb.offsetHeight / 2);
    }
  }

  // ----- Search (this table only) -----
  let searchTimer = null;
  search.on("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = search.property("value");
      if (lastState) refresh(lastState.filtered, true);
    }, SEARCH_DELAY);
  });

  // ----- CSV export -----
  exportBtn.on("click", () => {
    if (!rows.length) return;
    const csv = d3.csvFormat(rows.map((d) => ({
      organization: d.name,
      state: d.state ?? "",
      entity_type: d.entityType,
      submission_date: fmtISO(d.date),
      individuals_affected: d.people,
      breach_type: d.breachTypes.join("; "),
      location: d.locations.join("; "),
      vendor_involved: d.vendor,
      business_associate_present: d.baPresent,
      potential_placeholder: d.placeholder,
      status: d.status,
      ocr_summary: d.description,
    })));
    const f = lastState.state.filters;
    const bits = [regionLabel(f.region, data) || "all-US", f.dateRange ? dateRangeLabel(f.dateRange) : "all-years"];
    if (query.trim()) bits.push(query.trim());
    const slug = bits.join("_").toLowerCase().replace(/\+/g, "plus").replace(/[^a-z0-9_]+/g, "-").replace(/-+/g, "-").replace(/(^-|-$)/g, "");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `breaches_${slug}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // Rebuild the list; back to the top only when the list itself changed.
  function refresh(filtered, force = false) {
    const key = JSON.stringify([lastState.state.filters, sort, query.trim().toLowerCase()]);
    const changed = force || key !== listKey;
    listKey = key;
    rows = buildRows(filtered);
    allCount = filtered.length;
    if (changed) {
      shown = CHUNK;
      scroller.node().scrollTop = 0;
    }
    const q = query.trim();
    count.text(q ? `${fmtInt(rows.length)} of ${fmtInt(allCount)} breaches` : `${fmtInt(allCount)} breaches`);
    exportBtn.property("disabled", !rows.length);
    ths.attr("aria-sort", (c) => (c.key === sort.key ? (sort.dir === "asc" ? "ascending" : "descending") : null))
      .classed("is-sorted", (c) => c.key === sort.key)
      .select(".arrow").text((c) => (c.key === sort.key ? (sort.dir === "asc" ? " ↑" : " ↓") : ""));
    render();
  }

  return {
    update({ state, filtered }) {
      const before = marked;
      lastState = { state, filtered };
      sort = state.display.tableSort ?? { key: "people", dir: "desc" };
      marked = new Set(state.selectedBreaches);
      refresh(filtered);
      // A breach just marked somewhere else (a dot in E): scroll the table to its row.
      const added = state.selectedBreaches.filter((id) => !before.has(id));
      if (!selfMark && added.length) scrollToRow(added[added.length - 1]);
      selfMark = false;
    },
  };
}
