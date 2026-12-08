// F. Vendor involvement
//
// Shows:  two aligned 100% bars: share of breaches and share of people affected, each split
//         into vendor-involved (orange) and no vendor (blue), with % and count in each
//         segment. When a region is picked, a dark tick on each bar marks the US share.
//         With 2+ breaches, the people bar marks the largest breach's slice with a dashed
//         divider and a bracket naming it; clicking the name marks that breach (as in E/G).
// Reads:  select(["vendor"]) (ignores its own vendor filter, so both segments stay);
//         US = select(["vendor", "region"]).
// Writes: filters.vendor: click a segment (either bar) to keep only that group; click it
//         again to go back to all. The other group fades.
// Tasks:  U1T2 (how much of the damage comes through vendors), U2T2, User 3's
//         "how much harm comes from vendors".

import { fitHint, setupPanel, tooltip, fmtInt, fmtCompact } from "./_panel.js";
import { COLORS } from "../constants.js";
import { regionLabel } from "../filters.js";

const d3 = window.d3;

const HOVER_DELAY = 250;     // ms, same as the other views
const BAR_H = 36;
const GAP = 2;               // white gap between the two segments
const GROUPS = [
  { key: "vendor", label: "Vendor involved", color: COLORS.vendor, test: (d) => d.vendor },
  { key: "direct", label: "No vendor", color: COLORS.direct, test: (d) => !d.vendor },
];

// Two shares as whole percents that add up to 100 ("<1%" / ">99%" at the extremes).
function pctPair(a, b) {
  const t = a + b;
  if (!t) return ["–", "–"];
  const f = a / t;
  if (f > 0 && f < 0.005) return ["<1%", ">99%"];
  if (f < 1 && f > 0.995) return [">99%", "<1%"];
  const r = Math.round(f * 100);
  return [`${r}%`, `${100 - r}%`];
}
const pct1 = (f) => (f > 0 && f < 0.005 ? "<1%" : f < 1 && f > 0.995 ? ">99%" : `${Math.round(f * 100)}%`);

// "Conduent Business Services LLC" -> "Conduent Business Services".
function shortName(name) {
  let s = name.replace(/\s*\(.*?\)\s*$/, "").replace(/\s*[“"].*?[”"]\s*$/, "").trim();
  const suffix = /,?\s+(inc\.?|incorporated|llc|l\.l\.c\.|corporation|corp\.?|co\.|company|ltd\.?|l\.?p\.?|p\.?c\.?|pllc)$/i;
  while (suffix.test(s)) s = s.replace(suffix, "").trim();
  return s.replace(/,$/, "") || name;
}

function split(rows) {
  const g = { vendor: { n: 0, p: 0, rows: [] }, direct: { n: 0, p: 0, rows: [] } };
  for (const d of rows) {
    const k = d.vendor ? "vendor" : "direct";
    g[k].n += 1;
    g[k].p += d.people;
    g[k].rows.push(d);
  }
  return g;
}

export function create(el, { data, actions }) {
  const SOURCE = "vendorBars";
  const body = setupPanel(el, "Vendor involvement");
  const note = d3.select(el).select(".panel-header").classed("vb-header", true)
    .append("span").attr("class", "panel-note");
  // Hint, shown until a bar is clicked; the region name (note) takes precedence.
  const hint = d3.select(el).select(".panel-header").append("span").attr("class", "panel-note view-hint")
    .text("Click a bar to filter");
  const setHint = fitHint(hint.node());
  const root = d3.select(body).classed("vb-body", true);
  const svg = root.append("svg").attr("class", "vb-svg").attr("role", "img")
    .attr("aria-label", "Share of breaches and of people affected with and without a vendor involved");
  const empty = root.append("div").attr("class", "hm-empty").text("No breaches match these filters.");
  // Legend at the bottom of the panel, in line with the Breach size legend beside it.
  const legend = root.append("div").attr("class", "vb-legend");
  const tip = tooltip();

  let model = null;
  let hoverKey = null;
  let hoverTimer = null;
  let lastPointer = null;

  // ----- Hover: both segments of the group get an outline; tooltip after a short delay -----
  function startHover(key, event) {
    lastPointer = event;
    if (key === hoverKey) return tip.move(event);
    cancelHover();
    hoverKey = key;
    styleHover();
    hoverTimer = setTimeout(() => tip.show((div) => buildTip(div, key), lastPointer), HOVER_DELAY);
  }
  function cancelHover() {
    clearTimeout(hoverTimer);
    hoverTimer = null;
    hoverKey = null;
    styleHover();
    tip.hide();
  }
  function styleHover() {
    svg.selectAll("rect.vb-seg").classed("is-hover", (s) => s.key === hoverKey);
  }

  function buildTip(div, key) {
    const m = model;
    const grp = GROUPS.find((g) => g.key === key);
    const s = m.sel[key];
    const title = div.append("div").attr("class", "tt-title tt-row");
    title.append("span").attr("class", "tt-key").style("background", grp.color);
    title.append("span").text(grp.label);
    const row = (value, label) => {
      const r = div.append("div").attr("class", "tt-row");
      r.append("span").attr("class", "tt-value").text(value);
      r.append("span").attr("class", "tt-label").text(label);
    };
    row(fmtInt(s.n), `breaches · ${pct1(m.totN ? s.n / m.totN : 0)} of all`);
    row(fmtCompact(s.p), `people affected · ${pct1(m.totP ? s.p / m.totP : 0)} of all`);
    if (s.n) {
      row(fmtCompact(d3.median(s.rows, (d) => d.people)), "people in the median breach");
      const top = d3.greatest(s.rows, (d) => d.people);
      div.append("div").attr("class", "tt-section").text("Largest breach");
      row(fmtCompact(top.people), `${top.name}${top.state ? `, ${top.state}` : ""}`);
    }
    if (m.regionOn) {
      div.append("div").attr("class", "tt-section").text("US");
      const u = m.us[key];
      row(pct1(m.usTotN ? u.n / m.usTotN : 0), "of breaches");
      row(pct1(m.usTotP ? u.p / m.usTotP : 0), "of people affected");
    }
  }

  // ----- Drawing -----
  function draw() {
    if (!model) return;
    const W = Math.max(160, body.clientWidth);
    const m = model;
    const y1 = 24;
    const y2 = y1 + BAR_H + 74;
    const H = y2 + BAR_H + 26;
    svg.attr("width", W).attr("height", H).attr("viewBox", `0 0 ${W} ${H}`);
    svg.style("display", m.totN ? null : "none");

    const bars = [
      { key: "n", y: y1, title: "Share of breaches", total: `${fmtInt(m.totN)} total`,
        a: m.sel.vendor.n, b: m.sel.direct.n, fmt: fmtInt, us: m.regionOn ? m.usShareN : null },
      { key: "p", y: y2, title: "Share of people affected", total: `${fmtCompact(m.totP)} total`,
        a: m.sel.vendor.p, b: m.sel.direct.p, fmt: fmtCompact, us: m.regionOn ? m.usShareP : null },
    ];

    const gBar = svg.selectAll("g.vb-bar").data(bars, (d) => d.key).join((e) => {
      const g = e.append("g").attr("class", "vb-bar");
      g.append("text").attr("class", "vb-title");
      g.append("g").attr("class", "vb-segs");
      g.append("g").attr("class", "vb-mark");
      g.append("g").attr("class", "vb-us");
      return g;
    });

    gBar.each(function (bar) {
      const g = d3.select(this);
      const t = bar.a + bar.b;
      const xa = t ? (W * bar.a) / t : 0;
      const [pa, pb] = pctPair(bar.a, bar.b);
      // Segments: the gap sits on the boundary; a segment with nothing in it isn't drawn.
      const segs = [
        { key: "vendor", x0: 0, x1: bar.b ? xa - GAP / 2 : W, value: bar.a, pct: pa, color: COLORS.vendor },
        { key: "direct", x0: bar.a ? xa + GAP / 2 : 0, x1: W, value: bar.b, pct: pb, color: COLORS.direct },
      ].filter((s) => s.value > 0);
      const dim = (s) => m.vendorFilter !== "all" && m.vendorFilter !== s.key;

      g.select("text.vb-title").attr("x", 0).attr("y", bar.y - (bar.key === "p" ? 30 : 8))
        .text(bar.title).selectAll("tspan").data([bar.total]).join("tspan")
        .attr("class", "vb-total").text((d) => `  ${d}`);

      const sg = g.select("g.vb-segs");
      sg.selectAll("rect.vb-seg").data(segs, (s) => s.key).join("rect")
        .attr("class", "vb-seg")
        .attr("x", (s) => s.x0).attr("y", bar.y)
        .attr("width", (s) => Math.max(0, s.x1 - s.x0)).attr("height", BAR_H)
        .attr("rx", 4).attr("fill", (s) => s.color)
        .classed("is-dim", dim)
        .classed("is-hover", (s) => s.key === hoverKey)
        .on("mousemove", (event, s) => startHover(s.key, event))
        .on("mouseleave", cancelHover)
        .on("click", (event, s) => { cancelHover(); actions.clickVendor(s.key, SOURCE); });

      // Largest-breach divider position (people bar only).
      const mk = bar.key === "p" ? m.largest : null;
      const mkSeg = mk ? segs.find((s) => s.key === mk.group) : null;
      const inner = mk ? (mk.group === "vendor" ? W * mk.share : W - W * mk.share) : null;
      // No divider for a sliver (under 2px) or when the slice fills its whole segment.
      const showDivider = mkSeg && W * mk.share >= 2
        && Math.abs(inner - (mk.group === "vendor" ? mkSeg.x1 : mkSeg.x0)) >= 3;
      // Labels keep clear of the US tick. (The divider instead breaks around a label.)
      const lines = bar.us != null ? [W * bar.us] : [];

      // Free stretches of a segment between those lines (5px clearance each side).
      const freeSpans = (s) => {
        let spans = [[s.x0 + 6, s.x1 - 6]];
        for (const x of lines) {
          spans = spans.flatMap(([a, b]) => (x + 5 <= a || x - 5 >= b ? [[a, b]] : [[a, x - 5], [x + 5, b]]));
        }
        return spans.filter(([a, b]) => b > a);
      };

      // Labels inside the segments: "35% · 279". Vendor labels sit at the left end, no-vendor
      // labels at the right end, in the first free stretch wide enough; if none is, drop the
      // count, then the label.
      sg.selectAll("text.vb-seglabel").data(segs, (s) => s.key).join((e) => {
        const tx = e.append("text").attr("class", "vb-seglabel");
        tx.append("tspan").attr("class", "p");
        tx.append("tspan").attr("class", "c");
        return tx;
      })
        .attr("y", bar.y + BAR_H / 2 + 4.5)
        .attr("text-anchor", (s) => (s.key === "vendor" ? "start" : "end"))
        .classed("is-dim", dim)
        .each(function (s) {
          const tx = d3.select(this).style("display", null);
          tx.select("tspan.p").text(s.pct);
          const spans = freeSpans(s);
          if (s.key === "direct") spans.reverse();
          for (const count of [` · ${bar.fmt(s.value)}`, ""]) {
            tx.select("tspan.c").text(count);
            const w = this.getComputedTextLength();
            const span = spans.find(([a, b]) => b - a >= w);
            if (span) return tx.attr("x", s.key === "vendor" ? span[0] + 2 : span[1] - 2);
          }
          tx.style("display", "none");
        });

      // Largest breach on the people bar: its slice sits at the outer end of its segment.
      const mg = g.select("g.vb-mark").classed("is-dim", mk ? dim({ key: mk.group }) : false);
      mg.selectAll("*").remove();
      if (mk) {
        if (showDivider) {
          // Full height, or just top and bottom stubs where a segment label crosses it.
          const crossed = sg.selectAll("text.vb-seglabel").nodes().some((t) => {
            if (t.style.display === "none") return false;
            const bb = t.getBBox();
            return inner > bb.x - 3 && inner < bb.x + bb.width + 3;
          });
          const parts = crossed
            ? [[bar.y + 1, bar.y + 9], [bar.y + BAR_H - 9, bar.y + BAR_H - 1]]
            : [[bar.y + 1, bar.y + BAR_H - 1]];
          for (const [a, b] of parts) {
            mg.append("line").attr("class", "vb-divider").attr("x1", inner).attr("x2", inner).attr("y1", a).attr("y2", b);
          }
        }
        // At least a few px wide, so a small breach's bracket is still visible.
        const [bx0, bx1] = mk.group === "vendor"
          ? [1, Math.max(5, inner - 1)]
          : [Math.min(W - 5, inner + 1), W - 1];
        mg.append("path").attr("class", "vb-bracket")
          .attr("d", `M${bx0},${bar.y - 4} V${bar.y - 9} H${bx1} V${bar.y - 4}`);
        // The label marks / unmarks that breach (same as clicking its dot in E or its row in
        // the table): blue highlight here, blue row in the table, ring in E.
        const link = mg.append("g").attr("class", "vb-marklink")
          .classed("is-marked", m.largestMarked)
          .attr("role", "button").attr("tabindex", 0)
          .attr("aria-pressed", m.largestMarked)
          .on("click", () => actions.toggleBreach(mk.id, SOURCE))
          .on("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); actions.toggleBreach(mk.id, SOURCE); }
          });
        const hit = link.append("rect").attr("class", "vb-markhit").attr("rx", 3);
        const label = link.append("text").attr("class", "vb-marklabel")
          .attr("x", mk.group === "vendor" ? 3 : W - 3).attr("y", bar.y - 14)
          .attr("text-anchor", mk.group === "vendor" ? "start" : "end");
        // "1 breach (Conduent Business Services, NJ): 46% of people"; shorten the name to fit.
        const where = mk.state ? `, ${mk.state}` : "";
        const text = (name) => `1 breach (${name}${where}): ${pct1(mk.share)} of people`;
        for (let k = mk.name.length; k >= 3; k--) {
          label.text(text(k === mk.name.length ? mk.name : `${mk.name.slice(0, k).trimEnd()}…`));
          if (label.node().getComputedTextLength() <= W - 6) break;
        }
        const bb = label.node().getBBox();
        hit.attr("x", bb.x - 3).attr("y", bb.y - 1.5).attr("width", bb.width + 6).attr("height", bb.height + 3);
      }

      // US tick: white casing + dark line, "US 35%" underneath (kept inside the bar's width).
      const ug = g.select("g.vb-us");
      ug.selectAll("*").remove();
      if (bar.us != null) {
        const ux = W * bar.us;
        ug.append("line").attr("class", "casing").attr("x1", ux).attr("x2", ux).attr("y1", bar.y - 3).attr("y2", bar.y + BAR_H + 3);
        ug.append("line").attr("class", "tick").attr("x1", ux).attr("x2", ux).attr("y1", bar.y - 3).attr("y2", bar.y + BAR_H + 3);
        const lt = ug.append("text").attr("class", "vb-uslabel").attr("y", bar.y + BAR_H + 16).text(`US ${pct1(bar.us)}`);
        const lw = lt.node().getComputedTextLength();
        lt.attr("x", Math.min(W - lw / 2, Math.max(lw / 2, ux))).attr("text-anchor", "middle");
      }
    });
  }

  const ro = new ResizeObserver(() => draw());
  ro.observe(body);

  return {
    update({ state, select }) {
      cancelHover();
      const rows = select(["vendor"]);
      const regionOn = state.filters.region.states.length > 0;
      const usRows = regionOn ? select(["vendor", "region"]) : rows;
      const sel = split(rows);
      const us = split(usRows);
      const totN = rows.length;
      const totP = sel.vendor.p + sel.direct.p;
      const usTotN = usRows.length;
      const usTotP = us.vendor.p + us.direct.p;

      const top = d3.greatest(rows, (d) => d.people);
      const share = top && totP ? top.people / totP : 0;
      const largest = top && rows.length >= 2
        ? { id: top.id, group: top.vendor ? "vendor" : "direct", share, name: shortName(top.name), state: top.state }
        : null;

      model = {
        sel, us, totN, totP, usTotN, usTotP, regionOn, largest,
        largestMarked: largest ? state.selectedBreaches.includes(largest.id) : false,
        vendorFilter: state.filters.vendor,
        usShareN: usTotN ? us.vendor.n / usTotN : 0,
        usShareP: usTotP ? us.vendor.p / usTotP : 0,
      };

      const where = regionOn ? regionLabel(state.filters.region, data) : "";
      note.text(where).attr("title", where || null).style("display", where ? null : "none");
      setHint(!where && state.filters.vendor === "all");

      legend.selectAll("*").remove();
      const keys = [...GROUPS.map((g) => ({ cls: `vb-k-${g.key}`, text: g.label }))];
      if (regionOn) keys.push({ cls: "vb-k-us", text: "US" });
      for (const k of keys) {
        const s = legend.append("span").attr("class", "sz-lg");
        s.append("span").attr("class", `vb-k ${k.cls}`);
        s.append("span").text(k.text);
      }

      empty.style("display", totN ? "none" : null);
      draw();
    },
  };
}
