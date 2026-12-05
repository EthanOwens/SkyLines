// Pure table grid helpers. Imported by bare Node in scripts/, so: relative imports with a
// .ts extension, no "@/" aliases, erasable TypeScript only.

import { cellKey, createCellDisplay, parseCellKey, rewriteFormulaRefs, usesVolatileFunctions } from "./formula.ts";
import { deleteRuleLines, insertRuleLines, moveRuleLines, type ConditionalRule } from "./conditional.ts";
import { deleteMerges, insertMerges, mergeAt, moveMerges, type Merge } from "./merges.ts";
import { deleteColumnTypes, insertColumnTypes, moveColumnTypes, type ColumnTypes } from "./cellType.ts";
import type { CellStyle } from "./styles.ts";

export const TABLE_GUTTER_WIDTH = 36;
export const TABLE_HEADER_HEIGHT = 24;
export const DEFAULT_COLUMNS = 4;
export const DEFAULT_ROWS = 5;
export const DEFAULT_COL_WIDTH = 100;
export const DEFAULT_ROW_HEIGHT = 28;
export const MIN_COL_WIDTH = 40;
export const MIN_ROW_HEIGHT = 20;
export const MAX_COLUMNS = 100;
export const MAX_ROWS = 500;

export type Pos = { col: number; row: number };
export type Range = { c0: number; c1: number; r0: number; r1: number };
export type Axis = "col" | "row";
export type Grid = {
  colWidths: number[];
  rowHeights: number[];
  cells: Record<string, string>;
  styles: Record<string, CellStyle>;
  // Mirrors settings.merges; left undefined by callers that don't track merges.
  merges?: Merge[];
  // Mirrors settings.conditional, likewise optional.
  conditional?: ConditionalRule[];
  // Mirrors settings.columnTypes, keyed by column index.
  columnTypes?: ColumnTypes;
};
export type GridWithSize = Grid & { w: number; h: number };

// Ctrl-toggled whole columns or rows besides the anchor/focus range.
export type MultiSelection = { axis: Axis; ranges: Range[] };

export function sum(values: number[]) {
  return values.reduce((a, b) => a + b, 0);
}

export function span(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

export function withSize(grid: Grid): GridWithSize {
  return {
    ...grid,
    w: TABLE_GUTTER_WIDTH + sum(grid.colWidths),
    h: TABLE_HEADER_HEIGHT + sum(grid.rowHeights),
  };
}

function remapCells(grid: Grid, map: (pos: Pos) => Pos | null) {
  const cells: Record<string, string> = {};
  for (const [key, value] of Object.entries(grid.cells)) {
    const pos = parseCellKey(key);
    const moved = pos && map(pos);
    if (moved) cells[cellKey(moved.col, moved.row)] = rewriteFormulaRefs(value, map);
  }
  // Styles move with their cells; an unchanged entry keeps its identity for memoized cells.
  const styles: Record<string, CellStyle> = {};
  for (const [key, value] of Object.entries(grid.styles)) {
    const pos = parseCellKey(key);
    const moved = pos && map(pos);
    if (moved) styles[cellKey(moved.col, moved.row)] = value;
  }
  return { cells, styles };
}

export function insertLines(grid: Grid, axis: Axis, at: number, count: number): GridWithSize {
  const sizes = axis === "col" ? grid.colWidths : grid.rowHeights;
  const fill = Array<number>(count).fill(axis === "col" ? DEFAULT_COL_WIDTH : DEFAULT_ROW_HEIGHT);
  const nextSizes = [...sizes.slice(0, at), ...fill, ...sizes.slice(at)];
  const { cells, styles } = remapCells(grid, (p) => {
    const i = axis === "col" ? p.col : p.row;
    if (i < at) return p;
    return axis === "col" ? { col: p.col + count, row: p.row } : { col: p.col, row: p.row + count };
  });
  const merges = grid.merges && insertMerges(grid.merges, axis, at, count);
  const conditional = grid.conditional && insertRuleLines(grid.conditional, axis, at, count);
  const columnTypes = axis === "col" && grid.columnTypes ? insertColumnTypes(grid.columnTypes, at, count) : grid.columnTypes;
  return withSize(
    axis === "col"
      ? { colWidths: nextSizes, rowHeights: grid.rowHeights, cells, styles, merges, conditional, columnTypes }
      : { colWidths: grid.colWidths, rowHeights: nextSizes, cells, styles, merges, conditional, columnTypes },
  );
}

// Returns null when it would remove every line on the axis.
export function deleteLines(grid: Grid, axis: Axis, start: number, end: number): GridWithSize | null {
  const sizes = axis === "col" ? grid.colWidths : grid.rowHeights;
  const count = end - start + 1;
  if (count >= sizes.length) return null;
  const nextSizes = [...sizes.slice(0, start), ...sizes.slice(end + 1)];
  const { cells, styles } = remapCells(grid, (p) => {
    const i = axis === "col" ? p.col : p.row;
    if (i < start) return p;
    if (i <= end) return null;
    return axis === "col" ? { col: p.col - count, row: p.row } : { col: p.col, row: p.row - count };
  });
  const merges = grid.merges && deleteMerges(grid.merges, axis, start, end);
  const conditional = grid.conditional && deleteRuleLines(grid.conditional, axis, start, end);
  const columnTypes = axis === "col" && grid.columnTypes ? deleteColumnTypes(grid.columnTypes, start, end) : grid.columnTypes;
  return withSize(
    axis === "col"
      ? { colWidths: nextSizes, rowHeights: grid.rowHeights, cells, styles, merges, conditional, columnTypes }
      : { colWidths: grid.colWidths, rowHeights: nextSizes, cells, styles, merges, conditional, columnTypes },
  );
}

// Moves lines start..end so the block begins at index `to` among the remaining lines.
export function moveLines(grid: Grid, axis: Axis, start: number, end: number, to: number): GridWithSize {
  const sizes = axis === "col" ? grid.colWidths : grid.rowHeights;
  const indices = sizes.map((_, i) => i);
  const remaining = indices.filter((i) => i < start || i > end);
  const block = indices.filter((i) => i >= start && i <= end);
  const order = [...remaining.slice(0, to), ...block, ...remaining.slice(to)];
  const newIndex: number[] = [];
  order.forEach((old, i) => (newIndex[old] = i));
  const nextSizes = order.map((i) => sizes[i]);
  const { cells, styles } = remapCells(grid, (p) => {
    if (axis === "col") return { col: newIndex[p.col] ?? p.col, row: p.row };
    return { col: p.col, row: newIndex[p.row] ?? p.row };
  });
  const merges = grid.merges && moveMerges(grid.merges, axis, (i) => newIndex[i] ?? i);
  const conditional = grid.conditional && moveRuleLines(grid.conditional, axis, (i) => newIndex[i] ?? i);
  const columnTypes =
    axis === "col" && grid.columnTypes ? moveColumnTypes(grid.columnTypes, (i) => newIndex[i] ?? i) : grid.columnTypes;
  return withSize(
    axis === "col"
      ? { colWidths: nextSizes, rowHeights: grid.rowHeights, cells, styles, merges, conditional, columnTypes }
      : { colWidths: grid.colWidths, rowHeights: nextSizes, cells, styles, merges, conditional, columnTypes },
  );
}

// Tab-separated rows; values with tabs, quotes or newlines are quoted like Excel does.
// Cells covered by a merge, other than its top-left, copy as empty so the value appears once.
export function toTsv(
  cells: Record<string, string>,
  rowIdx: number[],
  colIdx: number[],
  merges: readonly Merge[] = [],
): string {
  const lines: string[] = [];
  for (const r of rowIdx) {
    const line: string[] = [];
    for (const c of colIdx) {
      const m = mergeAt(merges, c, r);
      const value = m && (m.c0 !== c || m.r0 !== r) ? "" : (cells[cellKey(c, r)] ?? "");
      line.push(/[\t\n\r"]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
    }
    lines.push(line.join("\t"));
  }
  return lines.join("\n");
}

export function parseTsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let field = "";
  let quoted = false;
  let fieldStart = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"' && fieldStart) {
      quoted = true;
      fieldStart = false;
    } else if (ch === "\t") {
      rows[rows.length - 1].push(field);
      field = "";
      fieldStart = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      rows[rows.length - 1].push(field);
      rows.push([]);
      field = "";
      fieldStart = true;
    } else {
      field += ch;
      fieldStart = false;
    }
  }
  const last = rows[rows.length - 1];
  // A trailing newline (Excel adds one) doesn't make an extra row.
  if (last.length > 0 || field !== "" || rows.length === 1) last.push(field);
  else rows.pop();
  return rows;
}

const displayCache = new WeakMap<
  object,
  { cols: number; rows: number; volatile: boolean; display: ReturnType<typeof createCellDisplay> }
>();

// Shape updates replace `cells`, so the identity is a safe cache key. Tables using TODAY or NOW
// are rebuilt on every call so their results never go stale.
export function getCellDisplay(cells: Record<string, string>, cols: number, rows: number) {
  const hit = displayCache.get(cells);
  if (hit && !hit.volatile && hit.cols === cols && hit.rows === rows) return hit.display;
  const display = createCellDisplay(cells, cols, rows);
  displayCache.set(cells, { cols, rows, volatile: hit?.volatile ?? usesVolatileFunctions(cells), display });
  return display;
}
