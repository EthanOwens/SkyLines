// Column filters. Imported by bare Node in scripts/, so: relative imports with a .ts
// extension, no "@/" aliases, erasable TypeScript only.

// `values` lists the displayed values that stay visible ("" is the blanks); `contains` is a
// case-insensitive substring. A filter with neither is never stored.
export type ColumnFilter = { values?: string[]; contains?: string };
export type Filters = Record<string, ColumnFilter>;

// Rows from FIRST_FILTER_ROW down are filtered; row 1 holds the filter buttons.
export const FIRST_FILTER_ROW = 1;

// The column's distinct displayed values, sorted, with blanks reported separately.
export function distinctValues(valueAt: (row: number) => string, firstRow: number, lastRow: number) {
  const seen = new Set<string>();
  let blanks = false;
  for (let r = firstRow; r <= lastRow; r++) {
    const v = valueAt(r);
    if (v === "") blanks = true;
    else seen.add(v);
  }
  const values = [...seen].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
  return { values, blanks };
}

export function matchesFilter(filter: ColumnFilter, value: string): boolean {
  if (filter.values && !filter.values.includes(value)) return false;
  if (filter.contains && !value.toLowerCase().includes(filter.contains.toLowerCase())) return false;
  return true;
}

// Rows in firstRow..lastRow that fail any active filter.
export function filteredRows(
  filters: Filters,
  displayAt: (col: number, row: number) => string,
  firstRow: number,
  lastRow: number,
): number[] {
  const active = Object.entries(filters).map(([col, f]) => [Number(col), f] as const);
  const out: number[] = [];
  if (!active.length) return out;
  for (let r = firstRow; r <= lastRow; r++) {
    if (active.some(([col, f]) => !matchesFilter(f, displayAt(col, r)))) out.push(r);
  }
  return out;
}

// A filter built from the menu: every value ticked and no text means no filter (null).
export function buildFilter(selected: readonly string[], allValues: readonly string[], contains: string): ColumnFilter | null {
  const text = contains.trim();
  const all = allValues.every((v) => selected.includes(v));
  if (all && !text) return null;
  return { ...(all ? {} : { values: allValues.filter((v) => selected.includes(v)) }), ...(text ? { contains: text } : {}) };
}

export function withColumnFilter(filters: Filters, col: number, filter: ColumnFilter | null): Filters {
  const next = { ...filters };
  if (filter) next[String(col)] = filter;
  else delete next[String(col)];
  return next;
}

// Drops anything malformed from saved settings, so no undefined or stray key survives.
export function cleanFilters(raw: unknown): Filters {
  const out: Filters = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, value] of Object.entries(raw)) {
    if (!/^\d+$/.test(key) || !value || typeof value !== "object") continue;
    const { values, contains } = value as { values?: unknown; contains?: unknown };
    const filter: ColumnFilter = {};
    if (Array.isArray(values)) filter.values = values.filter((v): v is string => typeof v === "string");
    if (typeof contains === "string" && contains) filter.contains = contains;
    if (filter.values || filter.contains) out[key] = filter;
  }
  return out;
}

function remap(filters: Filters, map: (col: number) => number | null): Filters {
  const out: Filters = {};
  for (const [key, filter] of Object.entries(filters)) {
    const moved = map(Number(key));
    if (moved !== null) out[String(moved)] = filter;
  }
  return out;
}

export const insertFilterCols = (filters: Filters, at: number, count: number) =>
  remap(filters, (c) => (c >= at ? c + count : c));

export const deleteFilterCols = (filters: Filters, start: number, end: number) =>
  remap(filters, (c) => (c < start ? c : c <= end ? null : c - (end - start + 1)));

export const moveFilterCols = (filters: Filters, newIndex: (col: number) => number) => remap(filters, newIndex);

