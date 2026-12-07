// Shared constants for every view: colors, category orders and size classes.
// Change a color here (and in css/style.css) rather than inside a view.

export const COLORS = {
  vendor: "#e07b39",   // vendor-involved
  direct: "#3b6fb6",   // no vendor
  // Sequential light-to-dark teal for the tile map and heatmap. Teal, not blue, so "more"
  // never looks like "no vendor" (blue) or a selection (light blue). Same lightness steps
  // as the old blue ramp, so the label-color and fade thresholds still hold.
  seq: ["#eef7f6", "#7cc2b9", "#12605a"],
  // Size classes for timeline panel 2, darkest = largest (stacked at the base).
  size: {
    "1M+": "#3f2a78",
    "100k–1M": "#7a5cc0",
    "10k–100k": "#b7a6e0",
    "Under 10k": "#dcd3f2",
  },
  // Timeline (B). Counts use a neutral slate so they don't read as "direct" (blue) or "vendor".
  count: "#4b5d73",            // breaches reported
  countPlaceholder: "#d3dae3", // potential placeholders: light tint under slate stripes, stacked on top
  lineSelection: "#1f2937",    // share line for the selection (solid)
  lineUS: "#8a8a8a",           // share line for the US (dashed)
  timelineCard: "#f6f7f9",     // shaded box behind each timeline chart
  ink: "#2b2b2b",
  muted: "#8a8a8a",
  grid: "#eeeeee",
};

export const ENTITY_TYPES = [
  "Healthcare Provider", "Health Plan", "Business Associate", "Healthcare Clearinghouse",
];

export const BREACH_TYPES = [
  "Hacking/IT Incident", "Unauthorized Access/Disclosure", "Theft", "Loss",
  "Improper Disposal", "Other", "Unknown",
];

// Storage locations ("Location of Breached Information").
export const LOCATIONS = [
  "Network Server", "Email", "Paper/Films", "Electronic Medical Record",
  "Laptop", "Desktop Computer", "Other Portable Electronic Device", "Other",
];

// Size classes by people affected: [min, max).
export const SIZE_CLASSES = [
  { label: "Under 10k", min: 0, max: 1e4 },
  { label: "10k–100k", min: 1e4, max: 1e5 },
  { label: "100k–1M", min: 1e5, max: 1e6 },
  { label: "1M+", min: 1e6, max: Infinity },
];

// Quick-picks for the size filter: [min, max).
export const SIZE_QUICK_PICKS = [
  { label: "Under 100k", range: [0, 1e5] },
  { label: "100k–1M", range: [1e5, 1e6] },
  { label: "1M+", range: [1e6, Infinity] },
];

export const DEFAULT_SHARE_TYPE = "Hacking/IT Incident";

// U.S. Census Bureau regions (50 states + DC). Puerto Rico is not in any region.
export const CENSUS_REGIONS = [
  { name: "Northeast", states: ["CT", "ME", "MA", "NH", "RI", "VT", "NJ", "NY", "PA"] },
  { name: "Midwest", states: ["IL", "IN", "MI", "OH", "WI", "IA", "KS", "MN", "MO", "NE", "ND", "SD"] },
  { name: "South", states: ["DE", "DC", "FL", "GA", "MD", "NC", "SC", "VA", "WV",
                            "AL", "KY", "MS", "TN", "AR", "LA", "OK", "TX"] },
  { name: "West", states: ["AZ", "CO", "ID", "MT", "NV", "NM", "UT", "WY",
                           "AK", "CA", "HI", "OR", "WA"] },
];

// Plain-language notes shown in the filter menus.
export const NOTES = {
  multiValued: "A breach can list several, so counts add up to more than the total.",
  vendor: "Vendor involved: an outside vendor (a \"business associate\" such as a billing, IT or "
    + "records company) was involved in the breach or reported it. The Entity filter's Business "
    + "Associate option is narrower: only breaches a vendor reported itself.",
  placeholders: "Reports of exactly 500 or 501 people may be placeholders: organizations sometimes report "
    + "the minimum before they know the real count. The data can't tell us which ones are.",
  noState: "Breaches with no state (mostly U.S. territories) appear only under All US.",
};
