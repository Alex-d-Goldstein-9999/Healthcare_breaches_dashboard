// Small helpers shared by the views.

const d3 = window.d3;

export const fmtInt = d3.format(",");
export const fmtCompact = (n) => (n >= 1e6 ? d3.format(".3~s")(n).replace("G", "B") : d3.format(",")(n));
export const fmtPct = d3.format(".0%");

// A muted hint next to a panel's title ("Click a row to filter"). Returns set(on, texts):
// the hint shows only when asked to AND it fits on the title's line without wrapping,
// overflowing or pushing the panel's controls. texts can list shorter fallbacks, tried in
// order ("Click a row to filter", "Click to filter"); if none fits, the hint stays hidden.
export function fitHint(node) {
  const header = node.parentNode;
  let want = false;
  let texts = [node.textContent];
  const check = () => {
    node.style.display = "none";
    if (!want) return;
    const before = header.getBoundingClientRect().height;
    for (const t of texts) {
      node.textContent = t;
      node.style.display = "";
      const wraps = header.getBoundingClientRect().height > before + 3;
      const overflows = header.scrollWidth > header.clientWidth + 1 || node.scrollWidth > node.clientWidth + 1;
      if (!wraps && !overflows) return;
      node.style.display = "none";
    }
  };
  new ResizeObserver(check).observe(header);
  return (on, list) => {
    want = !!on;
    if (list) texts = [].concat(list);
    check();
  };
}

// One shared tooltip for the whole page. show(build, event): build(div) fills it using
// d3 + .text() (never innerHTML, since names come from the data).
let tooltipDiv = null;
export function tooltip() {
  if (!tooltipDiv) tooltipDiv = d3.select("body").append("div").attr("class", "tooltip").style("display", "none");
  return {
    show(build, event) {
      tooltipDiv.selectAll("*").remove();
      build(tooltipDiv);
      tooltipDiv.style("display", null);
      this.move(event);
    },
    move(event) {
      const node = tooltipDiv.node();
      const pad = 14;
      let x = event.clientX + pad;
      let y = event.clientY + pad;
      if (x + node.offsetWidth > window.innerWidth - 8) x = event.clientX - node.offsetWidth - pad;
      if (y + node.offsetHeight > window.innerHeight - 8) y = window.innerHeight - node.offsetHeight - 8;
      tooltipDiv.style("left", `${x}px`).style("top", `${y}px`);
    },
    hide() {
      tooltipDiv.style("display", "none");
    },
  };
}

// A two- or three-way toggle, e.g. Year | Quarter. options: [{ value, label }].
export function segmented(parent, options, onPick, ariaLabel) {
  const wrap = d3.select(parent).append("div").attr("class", "seg").attr("role", "group").attr("aria-label", ariaLabel);
  wrap.selectAll("button").data(options).join("button")
    .attr("type", "button").text((d) => d.label)
    .on("click", (event, d) => onPick(d.value));
  return {
    set(value) {
      wrap.selectAll("button").classed("is-on", (d) => d.value === value).attr("aria-pressed", (d) => d.value === value);
    },
  };
}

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
