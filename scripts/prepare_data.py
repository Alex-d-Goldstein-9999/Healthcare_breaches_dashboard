#!/usr/bin/env python3
"""
Prepare the HHS breach data and Census state populations for the dashboard.

What it does
  1. STACKS the two HHS breach portal exports (cases under investigation and the
     archive) into one table, tagging each row with its case status.
  2. CLEANS that table: parses dates and counts, splits multi-valued fields,
     standardizes category spellings, and removes exact duplicates.
  3. DERIVES the fields the dashboard needs: year, quarter, vendor involved,
     placeholder count.
  4. BUILDS a state lookup table from the Census file (postal code, name,
     population) and JOINS it to the breaches on the two-letter state code.
  5. WRITES a report of every row it dropped, flagged or could not match.

Inputs (download the two HHS lists on the same day)
  --open     HHS OCR breach portal export: "Cases Currently Under Investigation"
  --archive  HHS OCR breach portal export: "Archive"
             CSV is easiest. Excel works too (.xlsx needs openpyxl; .xls needs xlrd).
  --census   Census Bureau Vintage 2025 state totals, NST-EST2025-ALLDATA.csv
             (census.gov > Population Estimates > State Population Totals: 2020-2025)

Outputs (in --out, default ./data)
  breaches.csv     one row per breach report; list fields are separated by ";"
  states.csv       one row per state: code, name, population, pop_year
  prep_report.txt  row counts, duplicates, unmatched states and other checks
  possible_duplicates.csv  rows that look alike, kept, listed for a quick check

Usage
  python3 prepare_data.py --open open.csv --archive archive.csv \
      --census NST-EST2025-ALLDATA.csv [--pop-year 2025] [--out data]
"""

import argparse
import csv
import re
import sys
from pathlib import Path

import pandas as pd

# ---------------------------------------------------------------- lookups ----

# HHS export headers -> short column names used everywhere downstream.
HHS_COLUMNS = {
    "name of covered entity": "name",
    "state": "state",
    "covered entity type": "entity_type",
    "individuals affected": "individuals_affected",
    "breach submission date": "submission_date",
    "type of breach": "breach_type",
    "location of breached information": "location",
    "business associate present": "ba_present",
    "web description": "description",  # optional; not in every export
}
REQUIRED = [c for c in HHS_COLUMNS.values() if c != "description"]

ENTITY_TYPES = {
    "healthcare provider": "Healthcare Provider",
    "health plan": "Health Plan",
    "healthcare clearing house": "Healthcare Clearinghouse",
    "healthcare clearinghouse": "Healthcare Clearinghouse",
    "business associate": "Business Associate",
}

BREACH_TYPES = {
    "hacking/it incident": "Hacking/IT Incident",
    "unauthorized access/disclosure": "Unauthorized Access/Disclosure",
    "theft": "Theft",
    "loss": "Loss",
    "improper disposal": "Improper Disposal",
    "other": "Other",
    "unknown": "Unknown",
}

LOCATIONS = {
    "desktop computer": "Desktop Computer",
    "electronic medical record": "Electronic Medical Record",
    "email": "Email",
    "laptop": "Laptop",
    "network server": "Network Server",
    "other portable electronic device": "Other Portable Electronic Device",
    "paper/films": "Paper/Films",
    "other": "Other",
}

# Census names states in full; HHS uses postal codes. This is the bridge.
STATE_CODES = {
    "Alabama": "AL", "Alaska": "AK", "Arizona": "AZ", "Arkansas": "AR",
    "California": "CA", "Colorado": "CO", "Connecticut": "CT", "Delaware": "DE",
    "District of Columbia": "DC", "Florida": "FL", "Georgia": "GA", "Hawaii": "HI",
    "Idaho": "ID", "Illinois": "IL", "Indiana": "IN", "Iowa": "IA",
    "Kansas": "KS", "Kentucky": "KY", "Louisiana": "LA", "Maine": "ME",
    "Maryland": "MD", "Massachusetts": "MA", "Michigan": "MI", "Minnesota": "MN",
    "Mississippi": "MS", "Missouri": "MO", "Montana": "MT", "Nebraska": "NE",
    "Nevada": "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM",
    "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", "Ohio": "OH",
    "Oklahoma": "OK", "Oregon": "OR", "Pennsylvania": "PA", "Rhode Island": "RI",
    "South Carolina": "SC", "South Dakota": "SD", "Tennessee": "TN", "Texas": "TX",
    "Utah": "UT", "Vermont": "VT", "Virginia": "VA", "Washington": "WA",
    "West Virginia": "WV", "Wisconsin": "WI", "Wyoming": "WY", "Puerto Rico": "PR",
}

PLACEHOLDER_COUNTS = {500, 501}

# Tile grid map: each state is one square in an 11-column x 8-row grid, placed
# roughly where it sits on a US map ("." = empty cell). Puerto Rico sits bottom right.
TILE_GRID = [
    "AK .  .  .  .  .  .  .  .  .  ME",
    ".  .  .  .  .  WI .  .  .  VT NH",
    "WA ID MT ND MN IL MI .  NY MA .",
    "OR NV WY SD IA IN OH PA NJ CT RI",
    "CA UT CO NE MO KY WV VA MD DE .",
    ".  AZ NM KS AR TN NC SC DC .  .",
    ".  .  .  OK LA MS AL GA .  .  .",
    "HI .  .  TX .  .  .  .  FL .  PR",
]
TILE_POS = {code: (r, c)
            for r, row in enumerate(TILE_GRID)
            for c, code in enumerate(row.split()) if code != "."}

# Land borders between states (and DC). Corner-only touches (the Four Corners:
# AZ-CO, UT-NM) and water-only borders are left out. AK, HI and PR have none.
NEIGHBORS = {
    "AL": "FL GA MS TN", "AK": "", "AZ": "CA NM NV UT", "AR": "LA MO MS OK TN TX",
    "CA": "AZ NV OR", "CO": "KS NE NM OK UT WY", "CT": "MA NY RI", "DE": "MD NJ PA",
    "DC": "MD VA", "FL": "AL GA", "GA": "AL FL NC SC TN", "HI": "",
    "ID": "MT NV OR UT WA WY", "IL": "IA IN KY MO WI", "IN": "IL KY MI OH",
    "IA": "IL MN MO NE SD WI", "KS": "CO MO NE OK", "KY": "IL IN MO OH TN VA WV",
    "LA": "AR MS TX", "ME": "NH", "MD": "DC DE PA VA WV", "MA": "CT NH NY RI VT",
    "MI": "IN OH WI", "MN": "IA ND SD WI", "MS": "AL AR LA TN",
    "MO": "AR IA IL KS KY NE OK TN", "MT": "ID ND SD WY", "NE": "CO IA KS MO SD WY",
    "NV": "AZ CA ID OR UT", "NH": "MA ME VT", "NJ": "DE NY PA", "NM": "AZ CO OK TX",
    "NY": "CT MA NJ PA VT", "NC": "GA SC TN VA", "ND": "MN MT SD",
    "OH": "IN KY MI PA WV", "OK": "AR CO KS MO NM TX", "OR": "CA ID NV WA",
    "PA": "DE MD NJ NY OH WV", "RI": "CT MA", "SC": "GA NC", "SD": "IA MN MT ND NE WY",
    "TN": "AL AR GA KY MO MS NC VA", "TX": "AR LA NM OK", "UT": "AZ CO ID NV WY",
    "VT": "MA NH NY", "VA": "DC KY MD NC TN WV", "WA": "ID OR", "WV": "KY MD OH PA VA",
    "WI": "IA IL MI MN", "WY": "CO ID MT NE SD UT", "PR": "",
}
NEIGHBORS = {k: v.split() for k, v in NEIGHBORS.items()}


# ---------------------------------------------------------------- helpers ----

def squash(text):
    """Lowercase and collapse whitespace, for matching headers and labels."""
    return re.sub(r"\s+", " ", str(text)).strip().lower()


def find_header_row(rows, path):
    """Exports sometimes carry a title line above the header; find the real one.

    Matches on columns the portal always names correctly, because its CSV export
    can garble the first header (see repair_headers).
    """
    for i, row in enumerate(rows[:15]):
        cells = [squash(v) for v in row]
        if "covered entity type" in cells and "individuals affected" in cells:
            return i
    sys.exit(f"{path}: no header row with 'Covered Entity Type' and "
             f"'Individuals Affected' in the first 15 rows")


def repair_headers(headers):
    """Fix headers the portal's CSV export writes as internal names.

    The export can print "javax.faces.component.UIPanel@..." in place of
    "Name of Covered Entity" (the column before State) and of
    "Business Associate Present" (the column after the location column).
    The column order is fixed, so each one is renamed by its neighbor.
    """
    fixed = list(headers)
    repaired = 0
    for i, h in enumerate(fixed):
        if h in HHS_COLUMNS:
            continue
        before = fixed[i - 1] if i > 0 else None
        after = fixed[i + 1] if i + 1 < len(fixed) else None
        if after == "state" and "name of covered entity" not in fixed:
            fixed[i] = "name of covered entity"
            repaired += 1
        elif (before == "location of breached information"
              and "business associate present" not in fixed):
            fixed[i] = "business associate present"
            repaired += 1
    return fixed, repaired


def read_table(path):
    """Read a CSV or Excel export as text, starting at its header row."""
    if Path(path).suffix.lower() in (".xls", ".xlsx"):
        raw = pd.read_excel(path, header=None, dtype=str)
        start = find_header_row(raw.fillna("").values.tolist(), path)
        df = raw.iloc[start + 1:].copy()
        df.columns = raw.iloc[start].tolist()
        return df
    with open(path, newline="", encoding="utf-8-sig", errors="replace") as f:
        first_rows = [row for _, row in zip(range(15), csv.reader(f))]
    start = find_header_row(first_rows, path)
    return pd.read_csv(path, skiprows=start, dtype=str,
                       encoding="utf-8-sig", encoding_errors="replace")


def read_hhs_export(path, status, report):
    """Read one HHS export and rename its columns."""
    df = read_table(path)
    headers, repaired = repair_headers([squash(v) for v in df.columns])
    if repaired:
        report.append(f"{Path(path).name}: repaired {repaired} garbled column "
                      f"header(s) from the portal's export")
    df.columns = headers
    df = df.rename(columns=HHS_COLUMNS)

    missing = [c for c in REQUIRED if c not in df.columns]
    if missing:
        sys.exit(f"{path}: missing columns {missing}; found {headers}")

    keep = REQUIRED + (["description"] if "description" in df.columns else [])
    df = df[keep].dropna(how="all")
    df["status"] = status
    return df


def clean_list(value, known):
    """Split a comma-separated field and standardize each label."""
    if pd.isna(value) or not str(value).strip():
        return "", []
    labels, unknown = [], []
    for part in str(value).split(","):
        key = squash(part)
        if not key:
            continue
        if key in known:
            labels.append(known[key])
        else:
            labels.append(part.strip())
            unknown.append(part.strip())
    # Keep order stable and drop repeats.
    labels = list(dict.fromkeys(labels))
    return ";".join(labels), unknown


# ------------------------------------------------------------------ steps ----

def stack_hhs(open_path, archive_path, report):
    """Step 1: stack the two exports into one table."""
    open_df = read_hhs_export(open_path, "Under Investigation", report)
    archive_df = read_hhs_export(archive_path, "Archived", report)
    report.append(f"Rows read: {len(open_df):,} under investigation, "
                  f"{len(archive_df):,} archived")
    df = pd.concat([open_df, archive_df], ignore_index=True)
    report.append(f"Rows after stacking: {len(df):,}")
    return df


def clean_hhs(df, report):
    """Step 2: parse, standardize and de-duplicate."""
    for col in df.columns:
        df[col] = df[col].astype("string").str.strip()

    df["name"] = df["name"].str.replace(r"\s+", " ", regex=True)
    df["state"] = df["state"].fillna("").str.upper()

    # Entity type
    df["entity_type"] = df["entity_type"].map(
        lambda v: ENTITY_TYPES.get(squash(v), v) if pd.notna(v) else v)
    odd_types = sorted(set(df["entity_type"].dropna()) - set(ENTITY_TYPES.values()))
    if odd_types:
        report.append(f"Unrecognized entity types (kept as-is): {odd_types}")

    # Individuals affected
    counts = pd.to_numeric(
        df["individuals_affected"].str.replace(",", "", regex=False),
        errors="coerce")
    bad_counts = counts.isna().sum()
    df["individuals_affected"] = counts.astype("Int64")

    # Submission date (portal format is MM/DD/YYYY)
    dates = pd.to_datetime(df["submission_date"], format="%m/%d/%Y", errors="coerce")
    retry = dates.isna() & df["submission_date"].notna()
    if retry.any():
        dates[retry] = pd.to_datetime(df.loc[retry, "submission_date"], errors="coerce")
    bad_dates = dates.isna().sum()
    df["submission_date"] = dates

    # Multi-valued fields
    unknown_labels = set()
    for col, known in (("breach_type", BREACH_TYPES), ("location", LOCATIONS)):
        parsed = df[col].map(lambda v: clean_list(v, known))
        df[col] = parsed.map(lambda p: p[0])
        for _, unknown in parsed:
            unknown_labels.update(unknown)
    if unknown_labels:
        report.append(f"Unrecognized type/location labels (kept as-is): "
                      f"{sorted(unknown_labels)}")

    df["ba_present"] = df["ba_present"].map(
        lambda v: squash(v) == "yes" if pd.notna(v) else False)

    # Drop rows that cannot be placed in time or size.
    unusable = df["submission_date"].isna() | df["individuals_affected"].isna()
    report.append(f"Rows dropped for an unreadable date ({bad_dates}) or "
                  f"count ({bad_counts}): {int(unusable.sum())}")
    df = df[~unusable].copy()

    # A report found in BOTH lists (a case that moved to the archive between the
    # two downloads) is one report: keep the archived copy, drop the other.
    key = ["name", "state", "submission_date", "individuals_affected",
           "breach_type", "location"]
    in_both = df.groupby(key, dropna=False)["status"].transform("nunique") > 1
    cross = in_both & (df["status"] == "Under Investigation")
    report.append(f"Reports found in both lists (kept the archived copy): {int(cross.sum())}")
    df = df[~cross].copy()

    # Identical rows inside ONE list stay: HHS counts them as separate reports
    # (often a vendor filing once per client). They are listed for review.
    same = df.duplicated(subset=key, keep=False)
    # Same organization, state and date with different details: usually separate
    # reports too (one per client or per incident), also listed for review.
    near = df.duplicated(subset=["name", "state", "submission_date"], keep=False) & ~same
    report.append(f"Identical rows within one list, kept as separate reports: {int(same.sum())}")
    report.append(f"Same organization, state and date with different details, kept: {int(near.sum())}")
    review = df[same | near].copy()
    review["reason"] = ["identical row in one list" if s else "same org, state and date"
                        for s in same[same | near]]
    review = review.sort_values(["name", "submission_date"])
    return df, review


def derive_fields(df, report):
    """Step 3: add the fields the dashboard filters and groups on."""
    df["year"] = df["submission_date"].dt.year
    df["quarter"] = (df["year"].astype(str) + "-Q"
                     + df["submission_date"].dt.quarter.astype(str))
    df["vendor_involved"] = df["ba_present"] | (df["entity_type"] == "Business Associate")
    df["placeholder"] = df["individuals_affected"].isin(PLACEHOLDER_COUNTS)

    first, last = df["submission_date"].min(), df["submission_date"].max()
    report.append(f"Submission dates: {first:%Y-%m-%d} to {last:%Y-%m-%d} "
                  f"(first and last years are partial)")
    report.append(f"Vendor involved: {int(df['vendor_involved'].sum()):,} reports; "
                  f"placeholder counts: {int(df['placeholder'].sum()):,} reports")
    return df


def build_states(census_path, pop_year, report):
    """Step 4a: one row per state from the Census file."""
    census = pd.read_csv(census_path, dtype=str, encoding_errors="replace")
    census.columns = [c.strip().upper() for c in census.columns]

    # Keep state-level rows only (summary level 040), not the nation or regions.
    states = census[census["SUMLEV"].str.lstrip("0") == "40"].copy()

    pop_cols = sorted(c for c in census.columns if re.fullmatch(r"POPESTIMATE\d{4}", c))
    if not pop_cols:
        sys.exit(f"{census_path}: no POPESTIMATEyyyy columns found")
    col = f"POPESTIMATE{pop_year}" if pop_year else pop_cols[-1]
    if col not in census.columns:
        sys.exit(f"{census_path}: no {col}; available: {pop_cols}")

    states["code"] = states["NAME"].str.strip().map(STATE_CODES)
    unmatched = states.loc[states["code"].isna(), "NAME"].tolist()
    if unmatched:
        report.append(f"Census rows with no postal code (dropped): {unmatched}")

    out = pd.DataFrame({
        "code": states["code"],
        "name": states["NAME"].str.strip(),
        "population": pd.to_numeric(states[col], errors="coerce").astype("Int64"),
        "pop_year": int(col[-4:]),
    }).dropna(subset=["code"]).sort_values("code")
    out["tile_row"] = out["code"].map(lambda c: TILE_POS[c][0])
    out["tile_col"] = out["code"].map(lambda c: TILE_POS[c][1])
    out["neighbors"] = out["code"].map(lambda c: ";".join(NEIGHBORS[c]))
    report.append(f"States in lookup: {len(out)} (population year {col[-4:]})")
    return out


def join_states(breaches, states, report):
    """Step 4b: join state names onto breaches and report what does not match."""
    merged = breaches.merge(states[["code", "name"]].rename(
        columns={"code": "state", "name": "state_name"}),
        on="state", how="left")

    no_match = merged[merged["state_name"].isna()]
    if len(no_match):
        counts = no_match["state"].replace("", "(blank)").value_counts()
        report.append("Breach states with no population (excluded from "
                      "per-capita rates, kept everywhere else):")
        for code, n in counts.items():
            report.append(f"  {code}: {n}")
    report.append(f"Breaches matched to a state population: "
                  f"{int(merged['state_name'].notna().sum()):,} of {len(merged):,}")
    return merged


# ------------------------------------------------------------------- main ----

def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--open", required=True, help="HHS 'under investigation' export")
    parser.add_argument("--archive", required=True, help="HHS 'archive' export")
    parser.add_argument("--census", required=True, help="NST-EST2025-ALLDATA.csv")
    parser.add_argument("--pop-year", type=int, default=None,
                        help="population year to use (default: latest in the file)")
    parser.add_argument("--out", default="data", help="output folder (default: data)")
    args = parser.parse_args()

    report = []
    breaches = stack_hhs(args.open, args.archive, report)
    breaches, review = clean_hhs(breaches, report)
    breaches = derive_fields(breaches, report)
    states = build_states(args.census, args.pop_year, report)
    breaches = join_states(breaches, states, report)

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    columns = ["name", "state", "state_name", "entity_type", "individuals_affected",
               "submission_date", "year", "quarter", "breach_type", "location",
               "ba_present", "vendor_involved", "placeholder", "status"]
    if "description" in breaches.columns:
        columns.append("description")
    breaches = breaches.sort_values("submission_date")
    breaches["submission_date"] = breaches["submission_date"].dt.strftime("%Y-%m-%d")
    breaches[columns].to_csv(out / "breaches.csv", index=False)
    states.to_csv(out / "states.csv", index=False)
    report.append(f"Wrote {len(breaches):,} breaches and {len(states)} states to {out}/")
    if len(review):
        review_cols = ["reason", "name", "state", "entity_type", "submission_date",
                       "individuals_affected", "breach_type", "location", "status"]
        review = review.assign(submission_date=review["submission_date"].dt.strftime("%Y-%m-%d"))
        review[review_cols].to_csv(out / "possible_duplicates.csv", index=False)
        report.append(f"Rows to review are listed in {out}/possible_duplicates.csv")
    (out / "prep_report.txt").write_text("\n".join(report) + "\n")
    print("\n".join(report))


if __name__ == "__main__":
    main()
