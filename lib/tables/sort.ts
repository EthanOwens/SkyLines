// Pure row sorting. Imported by bare Node in scripts/, so: relative imports with a .ts
// extension, no "@/" aliases, erasable TypeScript only.

import { permuteLines, span, type Grid, type GridWithSize } from "./grid.ts";

export type SortDir = "asc" | "desc";

// Numbers sort before text and blanks come last in either direction.
function sortKey(value: string): { rank: 0 | 1 | 2; num: number; text: string } {
  const trimmed = value.trim();
  if (trimmed === "") return { rank: 2, num: 0, text: "" };
  const num = Number(trimmed.replace(/,/g, ""));
  if (Number.isFinite(num)) return { rank: 0, num, text: "" };
  return { rank: 1, num: 0, text: trimmed.toLowerCase() };
}

// Negative when `a` sorts first. Equal values return 0 so a stable sort keeps their order.
export function compareValues(a: string, b: string, dir: SortDir = "asc"): number {
  const ka = sortKey(a);
  const kb = sortKey(b);
  if (ka.rank !== kb.rank) return ka.rank - kb.rank;
  const sign = dir === "asc" ? 1 : -1;
  if (ka.rank === 0) return sign * (ka.num - kb.num);
  if (ka.rank === 1) return sign * ka.text.localeCompare(kb.text, undefined, { sensitivity: "base" });
  return 0;
}

// The rows of `first..last` in their sorted order, as old row indices.
export function sortedRows(first: number, last: number, valueOf: (row: number) => string, dir: SortDir): number[] {
  return span(first, last)
    .map((row, at) => ({ row, at, value: valueOf(row) }))
    .sort((a, b) => compareValues(a.value, b.value, dir) || a.at - b.at)
    .map((entry) => entry.row);
}

export type SortResult = { ok: true; grid: GridWithSize; order: number[] } | { ok: false; reason: "merges" | "nothing" };

// Sorts whole rows first..last by the values of `col`. Refuses when a merge touches those rows.
export function sortRowsBy(
  grid: Grid,
  first: number,
  last: number,
  col: number,
  dir: SortDir,
  valueOf: (col: number, row: number) => string,
): SortResult {
  if (last <= first) return { ok: false, reason: "nothing" };
  if (grid.merges?.some((m) => m.r1 >= first && m.r0 <= last)) return { ok: false, reason: "merges" };
  const sorted = sortedRows(first, last, (row) => valueOf(col, row), dir);
  const order = grid.rowHeights.map((_, i) => (i < first || i > last ? i : sorted[i - first]));
  if (order.every((old, i) => old === i)) return { ok: false, reason: "nothing" };
  return { ok: true, grid: permuteLines(grid, "row", order, true), order };
}
