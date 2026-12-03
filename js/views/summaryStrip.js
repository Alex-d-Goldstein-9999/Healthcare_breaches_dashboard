// Summary strip: five key numbers for the current selection, each beside the total.
// "total" = the same filters with every state included: select(["region"]).
// Reads: filtered breaches and select(["region"]). Writes: nothing.

import { fmtInt, fmtCompact, fmtPct } from "./_panel.js";

const d3 = window.d3;

function stats(rows) {
  return {
    breaches: rows.length,
    people: d3.sum(rows, (d) => d.people),
    median: d3.median(rows, (d) => d.people) ?? 0,
    vendorShare: rows.length ? d3.mean(rows, (d) => (d.vendor ? 1 : 0)) : 0,
    placeholders: rows.filter((d) => d.placeholder).length,
  };
}

const CARDS = [
  { key: "breaches", label: "Breaches", fmt: fmtInt },
  { key: "people", label: "People affected", fmt: fmtCompact },
  { key: "median", label: "Median people per breach", fmt: fmtInt },
  { key: "vendorShare", label: "% vendor-involved", fmt: fmtPct },
  { key: "placeholders", label: "Potential placeholders", fmt: fmtInt },
];

export function create(el) {
  const root = window.d3.select(el).append("div").attr("class", "summary-cards");

  return {
    update({ filtered, select }) {
      const sel = stats(filtered);
      const us = stats(select(["region"]));
      const card = root.selectAll("div.summary-card").data(CARDS).join((enter) => {
        const c = enter.append("div").attr("class", "summary-card");
        c.append("div").attr("class", "label");
        const v = c.append("div");
        v.append("span").attr("class", "value");
        v.append("span").attr("class", "national");
        return c;
      });
      card.select(".label").text((d) => d.label);
      card.select(".value").text((d) => (sel.breaches || d.key === "breaches" ? d.fmt(sel[d.key]) : "–"));
      card.select(".national").text((d) => `total ${d.fmt(us[d.key])}`);
    },
  };
}
