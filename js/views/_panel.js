// Small helpers shared by the views.

const d3 = window.d3;

export const fmtInt = d3.format(",");
export const fmtCompact = (n) => (n >= 1e6 ? d3.format(".3~s")(n).replace("G", "B") : d3.format(",")(n));
export const fmtPct = d3.format(".0%");

// Gives a panel a header and an empty body; returns the body element to draw into.
export function setupPanel(el, title, note = "") {
  el.innerHTML = "";
  const header = d3.select(el).append("header").attr("class", "panel-header");
  header.append("h2").text(title);
  if (note) header.append("span").attr("class", "panel-note").text(note);
  return d3.select(el).append("div").attr("class", "panel-body").node();
}

// Temporary content for views not built yet: shows how many breaches this view would draw
// (with its own filter ignored, if it has one) and a to-do list.
export function renderPlaceholder(body, rows, todo, ignores = "") {
  const box = d3.select(body).selectAll("div.placeholder").data([null]).join("div").attr("class", "placeholder");
  box.selectAll("p.count").data([null]).join("p").attr("class", "count")
    .text(`${fmtInt(rows.length)} breaches to draw` + (ignores ? ` (ignores the ${ignores} filter)` : ""));
  box.selectAll("ul").data([null]).join("ul")
    .selectAll("li").data(todo).join("li").text((d) => d);
}
