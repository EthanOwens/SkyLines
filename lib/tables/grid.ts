// Pure table grid helpers. Imported by bare Node in scripts/, so: relative imports with a
// .ts extension, no "@/" aliases, erasable TypeScript only.

import {
  cellKey,
  createCellDisplay,
  parseCellKey,
  rewriteFormulaRefs,
  usesVolatileFunctions,
  type RefPos,
  type TableTok,
} from "./formula.ts";
import { linkedEnv, linkedVersion } from "./tableRefs.ts";
import { deleteRuleLines, insertRuleLines, moveRuleLines, type ConditionalRule } from "./conditional.ts";
import { deleteMerges, insertMerges, mergeAt, moveMerges, type Merge } from "./merges.ts";
import { deleteColumnTypes, insertColumnTypes, moveColumnTypes, type ColumnTypes } from "./cellType.ts";
import { deleteHidden, insertHidden, moveHidden } from "./hidden.ts";
import { deleteFilterCols, insertFilterCols, moveFilterCols, type Filters } from "./filter.ts";
import type { CellStyle } from "./styles.ts";

export const TABLE_GUTTER_WIDTH = 36;
export const TABLE_HEADER_HEIGHT = 24;
export const DEFAULT_COLUMNS = 4;
export const DEFAULT_ROWS = 5;
export const DEFAULT_COL_WIDTH = 100;
export const DEFAULT_ROW_HEIGHT = 28;
export const MIN_COL_WIDTH = 40;
export const MAX_COL_WIDTH = 600;
export const MIN_ROW_HEIGHT = 20;
export const MAX_COLUMNS = 100;
export const MAX_ROWS = 500;

export type Pos = { col: number; row: number };
export type Range = { c0: number; c1: number; r0: number; r1: number };
export type Axis = "col" | "row";
export type Grid = {
  // Mirrors settings.tableId: formulas that name this table by id are its own references.
  tableId?: string;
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
  // Mirror settings.hiddenRows / hiddenCols; hidden lines take no space in w and h.
  hiddenRows?: number[];
  hiddenCols?: number[];
  // Mirror settings.filters and the rows the last applied filter hid; those rows take no space either.
  filters?: Filters;
  filteredRows?: number[];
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
  const shown = (sizes: number[], hidden: number[] | undefined) =>
    sum(hidden?.length ? sizes.filter((_, i) => !hidden.includes(i)) : sizes);
  return {
    ...grid,
    w: TABLE_GUTTER_WIDTH + shown(grid.colWidths, grid.hiddenCols),
    h: TABLE_HEADER_HEIGHT + shown(grid.rowHeights, grid.filteredRows?.length ? [...(grid.hiddenRows ?? []), ...grid.filteredRows] : grid.hiddenRows),
  };
}

// A line edit as data, so the same edit can be replayed on formulas in other tables.
export type LineOp =
  | { kind: "insert"; axis: Axis; at: number; count: number }
  | { kind: "delete"; axis: Axis; start: number; end: number }
  // `order[i]` is the old index of the line that ends up at position i; a sort keeps ranges in place.
  | { kind: "permute"; axis: Axis; order: number[]; keepRanges?: boolean };

export function lineMap(op: LineOp): (p: Pos) => Pos | null {
  const shift = (p: Pos, axis: Axis, by: number): Pos => (axis === "col" ? { col: p.col + by, row: p.row } : { col: p.col, row: p.row + by });
  const at = (p: Pos, axis: Axis) => (axis === "col" ? p.col : p.row);
  if (op.kind === "insert") {
    return (p) => (at(p, op.axis) < op.at ? p : shift(p, op.axis, op.count));
  }
  if (op.kind === "delete") {
    const count = op.end - op.start + 1;
    return (p) => {
      const i = at(p, op.axis);
      return i < op.start ? p : i <= op.end ? null : shift(p, op.axis, -count);
    };
  }
  const newIndex: number[] = [];
  op.order.forEach((old, i) => (newIndex[old] = i));
  return (p) => (op.axis === "col" ? { col: newIndex[p.col] ?? p.col, row: p.row } : { col: p.col, row: newIndex[p.row] ?? p.row });
}

const keepsRanges = (op: LineOp) => op.kind === "permute" && !!op.keepRanges;

// Formulas in `cells` (another table's) that refer to `targetId` follow the edit made to it.
// Null when none changed.
export function rewriteExternalRefs(cells: Record<string, string>, targetId: string, op: LineOp): Record<string, string> | null {
  const map = lineMap(op);
  const keep = keepsRanges(op);
  const marker = `[[tbl:${targetId}]]`;
  let next: Record<string, string> | null = null;
  for (const [key, value] of Object.entries(cells)) {
    if (!value.startsWith("=") || !value.includes(marker)) continue;
    const rewritten = rewriteFormulaRefs(value, (p) =>
      p.table && "id" in p.table && p.table.id === targetId ? (keep && p.inRange ? p : map(p)) : p,
    );
    if (rewritten !== value) (next ??= { ...cells })[key] = rewritten;
  }
  return next;
}

function remapCells(grid: Grid, map: (pos: Pos) => Pos | null, keepRanges = false) {
  const isOwn = (table: TableTok | undefined) => !table || ("id" in table && table.id === grid.tableId);
  // A sort reorders cells but not the cells a range covers, so range endpoints stay put.
  // References to other tables don't move.
  const refMap = (p: RefPos) => (!isOwn(p.table) || (keepRanges && p.inRange) ? { col: p.col, row: p.row } : map(p));
  const cells: Record<string, string> = {};
  for (const [key, value] of Object.entries(grid.cells)) {
    const pos = parseCellKey(key);
    const moved = pos && map(pos);
    if (moved) cells[cellKey(moved.col, moved.row)] = rewriteFormulaRefs(value, refMap);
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

// The grid with its sizes along `axis` replaced and everything else already remapped.
function assemble(grid: Grid, axis: Axis, sizes: number[], rest: Pick<Grid, "cells" | "styles"> & Partial<Grid>): GridWithSize {
  const next: Grid = {
    colWidths: axis === "col" ? sizes : grid.colWidths,
    rowHeights: axis === "row" ? sizes : grid.rowHeights,
    ...(grid.hiddenRows && { hiddenRows: grid.hiddenRows }),
    ...(grid.hiddenCols && { hiddenCols: grid.hiddenCols }),
    ...(grid.filters && { filters: grid.filters }),
    ...(grid.filteredRows && { filteredRows: grid.filteredRows }),
    ...rest,
  };
  return withSize(next);
}

export function insertLines(grid: Grid, axis: Axis, at: number, count: number): GridWithSize {
  const sizes = axis === "col" ? grid.colWidths : grid.rowHeights;
  const fill = Array<number>(count).fill(axis === "col" ? DEFAULT_COL_WIDTH : DEFAULT_ROW_HEIGHT);
  const nextSizes = [...sizes.slice(0, at), ...fill, ...sizes.slice(at)];
  const { cells, styles } = remapCells(grid, lineMap({ kind: "insert", axis, at, count }));
  const merges = grid.merges && insertMerges(grid.merges, axis, at, count);
  const conditional = grid.conditional && insertRuleLines(grid.conditional, axis, at, count);
  const columnTypes = axis === "col" && grid.columnTypes ? insertColumnTypes(grid.columnTypes, at, count) : grid.columnTypes;
  const hidden = hiddenFor(grid, axis);
  return assemble(grid, axis, nextSizes, {
    cells,
    styles,
    merges,
    conditional,
    columnTypes,
    ...hiddenPatch(axis, hidden && insertHidden(hidden, at, count)),
    ...filterPatch(grid, axis, (rows) => insertHidden(rows, at, count), (f) => insertFilterCols(f, at, count)),
  });
}

// Returns null when it would remove every line on the axis.
export function deleteLines(grid: Grid, axis: Axis, start: number, end: number): GridWithSize | null {
  const sizes = axis === "col" ? grid.colWidths : grid.rowHeights;
  const count = end - start + 1;
  if (count >= sizes.length) return null;
  const nextSizes = [...sizes.slice(0, start), ...sizes.slice(end + 1)];
  const { cells, styles } = remapCells(grid, lineMap({ kind: "delete", axis, start, end }));
  const merges = grid.merges && deleteMerges(grid.merges, axis, start, end);
  const conditional = grid.conditional && deleteRuleLines(grid.conditional, axis, start, end);
  const columnTypes = axis === "col" && grid.columnTypes ? deleteColumnTypes(grid.columnTypes, start, end) : grid.columnTypes;
  const hidden = hiddenFor(grid, axis);
  return assemble(grid, axis, nextSizes, {
    cells,
    styles,
    merges,
    conditional,
    columnTypes,
    ...hiddenPatch(axis, hidden && deleteHidden(hidden, start, end)),
    ...filterPatch(grid, axis, (rows) => deleteHidden(rows, start, end), (f) => deleteFilterCols(f, start, end)),
  });
}

function hiddenFor(grid: Grid, axis: Axis) {
  return axis === "col" ? grid.hiddenCols : grid.hiddenRows;
}

function hiddenPatch(axis: Axis, hidden: number[] | undefined): Partial<Grid> {
  if (!hidden) return {};
  return axis === "col" ? { hiddenCols: hidden } : { hiddenRows: hidden };
}

// Filter columns and the rows they hid follow a line edit; a table left without filters keeps no hidden rows.
function filterPatch(
  grid: Grid,
  axis: Axis,
  rows: (list: number[]) => number[],
  cols: (filters: Filters) => Filters,
): Partial<Grid> {
  if (!grid.filters && !grid.filteredRows) return {};
  const filters = axis === "col" && grid.filters ? cols(grid.filters) : grid.filters;
  const filteredRows = axis === "row" && grid.filteredRows ? rows(grid.filteredRows) : grid.filteredRows;
  return {
    ...(filters && { filters }),
    ...(filteredRows && { filteredRows: filters && Object.keys(filters).length ? filteredRows : [] }),
  };
}

// Reorders the lines: `order[i]` is the old index of the line that ends up at position i.
// Cells, styles, sizes, formula references and the index-keyed settings all follow.
export function permuteLines(grid: Grid, axis: Axis, order: number[], keepRanges = false): GridWithSize {
  const sizes = axis === "col" ? grid.colWidths : grid.rowHeights;
  const newIndex: number[] = [];
  order.forEach((old, i) => (newIndex[old] = i));
  const nextSizes = order.map((i) => sizes[i]);
  const { cells, styles } = remapCells(grid, lineMap({ kind: "permute", axis, order }), keepRanges);
  const merges = grid.merges && moveMerges(grid.merges, axis, (i) => newIndex[i] ?? i);
  const conditional = keepRanges ? grid.conditional : grid.conditional && moveRuleLines(grid.conditional, axis, (i) => newIndex[i] ?? i);
  const columnTypes =
    axis === "col" && grid.columnTypes ? moveColumnTypes(grid.columnTypes, (i) => newIndex[i] ?? i) : grid.columnTypes;
  const hidden = hiddenFor(grid, axis);
  return assemble(grid, axis, nextSizes, {
    cells,
    styles,
    merges,
    conditional,
    columnTypes,
    ...hiddenPatch(axis, hidden && moveHidden(hidden, (i) => newIndex[i] ?? i)),
    ...filterPatch(grid, axis, (rows) => moveHidden(rows, (i) => newIndex[i] ?? i), (f) => moveFilterCols(f, (i) => newIndex[i] ?? i)),
  });
}

// The order that moves lines start..end so the block begins at index `to` among the remaining lines.
export function moveOrder(count: number, start: number, end: number, to: number): number[] {
  const indices = Array.from({ length: count }, (_, i) => i);
  const remaining = indices.filter((i) => i < start || i > end);
  const block = indices.filter((i) => i >= start && i <= end);
  return [...remaining.slice(0, to), ...block, ...remaining.slice(to)];
}

export function moveLines(grid: Grid, axis: Axis, start: number, end: number, to: number): GridWithSize {
  const sizes = axis === "col" ? grid.colWidths : grid.rowHeights;
  return permuteLines(grid, axis, moveOrder(sizes.length, start, end, to));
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
  {
    cols: number;
    rows: number;
    selfId: string;
    volatile: boolean;
    // Formulas that read other tables, which change without this table's cells changing.
    linked: boolean;
    version: number;
    display: ReturnType<typeof createCellDisplay>;
  }
>();

// Shape updates replace `cells`, so the identity is a safe cache key. Tables using TODAY or NOW
// are rebuilt on every call so their results never go stale; tables referencing other tables
// are rebuilt when the table index changes.
export function getCellDisplay(cells: Record<string, string>, cols: number, rows: number, tableId = "") {
  const hit = displayCache.get(cells);
  const version = linkedVersion();
  if (hit && !hit.volatile && hit.cols === cols && hit.rows === rows && hit.selfId === tableId && (!hit.linked || hit.version === version)) {
    return hit.display;
  }
  const display = createCellDisplay(cells, cols, rows, linkedEnv(), tableId);
  displayCache.set(cells, {
    cols,
    rows,
    selfId: tableId,
    volatile: hit?.volatile ?? usesVolatileFunctions(cells),
    linked: hit?.linked ?? Object.values(cells).some((text) => text.startsWith("=") && text.includes("!")),
    version,
    display,
  });
  return display;
}
