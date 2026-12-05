// Checkbox and date cell types: which type a cell has and how it is shown. Imported by bare Node in
// scripts/, so: relative imports with a .ts extension, no "@/" aliases, erasable TypeScript only.

import { formatCellValue } from "./format.ts";
import type { Range } from "./grid.ts";
import { patchStyles, type CellStyle, type CellType, type TableSettings } from "./styles.ts";

export type ColumnTypes = NonNullable<TableSettings["columnTypes"]>;

export const CELL_TYPES: { id: CellType; label: string }[] = [
  { id: "text", label: "Normal" },
  { id: "checkbox", label: "Checkbox" },
  { id: "dropdown", label: "Dropdown" },
  { id: "date", label: "Date" },
];

const DEFAULT_DATE_FORMAT = "date-long";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// A cell's own type wins; otherwise its column's, which skips the header row when that is on.
export function resolveCellType(
  style: CellStyle | undefined,
  columnTypes: ColumnTypes | undefined,
  headerRow: boolean | undefined,
  col: number,
  row: number,
): CellType {
  if (style?.type) return style.type;
  if (headerRow && row === 0) return "text";
  return columnTypes?.[String(col)]?.type ?? "text";
}

export function isChecked(display: string): boolean {
  return display.trim().toUpperCase() === "TRUE";
}

export function toggledCheckbox(display: string): "TRUE" | "FALSE" {
  return isChecked(display) ? "FALSE" : "TRUE";
}

// Date cells default to the long format; an ISO date or a formula result is shown as a date and
// anything else stays as typed.
export function cellDisplay(raw: string, display: string, style: CellStyle | undefined, type: CellType): string {
  if (type === "date" && (style?.numFmt ?? "general") === "general" && (ISO_DATE.test(raw.trim()) || raw.startsWith("="))) {
    return formatCellValue(display, { ...style, numFmt: DEFAULT_DATE_FORMAT });
  }
  return formatCellValue(display, style);
}

export function isIsoDate(text: string): boolean {
  return ISO_DATE.test(text);
}

// Rebuilds the entries so no undefined value reaches the shape props.
export function cleanColumnTypes(types: ColumnTypes | undefined): ColumnTypes {
  const out: ColumnTypes = {};
  for (const [col, entry] of Object.entries(types ?? {})) {
    if (!entry || entry.type === "text") continue;
    out[col] = entry.listId ? { type: entry.type, listId: entry.listId } : { type: entry.type };
  }
  return out;
}

// Gives the ranges `type`. A range covering whole columns sets those columns' type; any other
// cell stores a type only when it differs from what its column already gives it.
export function applyCellType(
  styles: Record<string, CellStyle>,
  columnTypes: ColumnTypes | undefined,
  ranges: Range[],
  type: CellType,
  rows: number,
  headerRow: boolean | undefined,
  listId?: string,
): { styles: Record<string, CellStyle>; columnTypes: ColumnTypes } {
  let nextStyles = styles;
  const nextTypes: ColumnTypes = { ...columnTypes };
  for (const r of ranges) {
    if (r.r0 === 0 && r.r1 === rows - 1) {
      for (let c = r.c0; c <= r.c1; c++) {
        if (type === "text") delete nextTypes[String(c)];
        else nextTypes[String(c)] = listId && type === "dropdown" ? { type, listId } : { type };
      }
      nextStyles = patchStyles(nextStyles, [r], { type: undefined, listId: undefined });
      continue;
    }
    for (let row = r.r0; row <= r.r1; row++) {
      for (let c = r.c0; c <= r.c1; c++) {
        const base = resolveCellType(undefined, nextTypes, headerRow, c, row);
        const baseList = nextTypes[String(c)]?.listId;
        const inherits = type === base && (type !== "dropdown" || baseList === listId);
        const cell: Range = { c0: c, c1: c, r0: row, r1: row };
        nextStyles = patchStyles(nextStyles, [cell], {
          type: inherits ? undefined : type,
          listId: inherits || type !== "dropdown" ? undefined : listId,
        });
      }
    }
  }
  return { styles: nextStyles, columnTypes: cleanColumnTypes(nextTypes) };
}

// Column types are keyed by column index, so they follow column insert, delete and move.
export function remapColumnTypes(types: ColumnTypes, map: (col: number) => number | null): ColumnTypes {
  const out: ColumnTypes = {};
  for (const [key, entry] of Object.entries(types)) {
    const moved = map(Number(key));
    if (moved !== null) out[String(moved)] = entry;
  }
  return out;
}

export const insertColumnTypes = (types: ColumnTypes, at: number, count: number) =>
  remapColumnTypes(types, (c) => (c >= at ? c + count : c));

export const deleteColumnTypes = (types: ColumnTypes, start: number, end: number) =>
  remapColumnTypes(types, (c) => (c < start ? c : c <= end ? null : c - (end - start + 1)));

export const moveColumnTypes = (types: ColumnTypes, newIndex: (col: number) => number) =>
  remapColumnTypes(types, newIndex);
