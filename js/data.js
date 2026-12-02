// Loads and parses the two CSV files once, at startup.
// Every view works with these parsed objects, never with raw CSV strings.

const d3 = window.d3;
const parseDate = d3.utcParse("%Y-%m-%d");

// One breach report. `id` is its row number and stays stable for the session,
// so views can refer to "the same breach" when highlighting or selecting.
function parseBreach(d, i) {
  return {
    id: i,
    name: d.name,
    state: d.state || null,                 // null for territories without a state (e.g., Puerto Rico rows)
    stateName: d.state_name || null,
    entityType: d.entity_type,
    people: +d.individuals_affected,
    date: parseDate(d.submission_date),
    year: +d.year,
    quarter: d.quarter,                     // e.g., "2024-Q3"
    breachTypes: d.breach_type ? d.breach_type.split(";") : [],
    locations: d.location ? d.location.split(";") : [],
    baPresent: d.ba_present === "True",
    vendor: d.vendor_involved === "True",
    placeholder: d.placeholder === "True",
    status: d.status,                       // "Under Investigation" | "Archived"
    description: d.description || "",      // OCR summary; archived cases only
  };
}

function parseState(d) {
  return {
    code: d.code,
    name: d.name,
    population: +d.population,
    popYear: +d.pop_year,
    tileRow: +d.tile_row,
    tileCol: +d.tile_col,
    neighbors: d.neighbors ? d.neighbors.split(";") : [],
  };
}

export async function loadData() {
  const [breaches, states] = await Promise.all([
    d3.csv("data/breaches.csv", parseBreach),
    d3.csv("data/states.csv", parseState),
  ]);

  const years = d3.extent(breaches, (d) => d.year);
  return {
    breaches,
    states,
    stateByCode: new Map(states.map((s) => [s.code, s])),
    meta: {
      years,                                  // [first, last]
      partialYears: [years[0], years[1]],     // first and last years are incomplete
      totalPeople: d3.sum(breaches, (d) => d.people),
    },
  };
}
