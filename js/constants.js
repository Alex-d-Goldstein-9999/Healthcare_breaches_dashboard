// Shared constants for every view: colors, category orders and size classes.
// Change a color here (and in css/style.css) rather than inside a view.

export const COLORS = {
  vendor: "#e07b39",   // vendor-involved
  direct: "#3b6fb6",   // no vendor
  // Sequential light-to-dark blue for the tile map and heatmap.
  seq: ["#f1f5fb", "#9cb9dd", "#1f4e8c"],
  // Size classes for timeline panel 2, darkest = largest (stacked at the base).
  size: {
    "1M+": "#3f2a78",
    "100k–1M": "#7a5cc0",
    "10k–100k": "#b7a6e0",
    "Under 10k": "#ebe6f7",
  },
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
