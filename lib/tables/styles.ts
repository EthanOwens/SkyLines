// Cell style and table settings types plus pure style helpers. Imported by bare Node in
// scripts/, so: relative imports with a .ts extension, no "@/" aliases, erasable TypeScript only.

import { cellKey } from "./formula.ts";
import type { Range } from "./grid.ts";

// A note-palette slot name ("note-3") or "#rrggbb".
export type CellColor = string;
export type BorderStyle = "thin" | "thick" | "none";
export type CellType = "text" | "checkbox" | "dropdown" | "date";

export type CellStyle = {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  color?: CellColor;
  fill?: CellColor;
  fontSize?: number;
  hAlign?: "left" | "center" | "right";
  vAlign?: "top" | "middle" | "bottom";
  wrap?: boolean;
  numFmt?: string;
  decimals?: number;
  border?: { top?: BorderStyle; right?: BorderStyle; bottom?: BorderStyle; left?: BorderStyle };
  type?: CellType;
  listId?: string;
  link?: string;
  comment?: string;
};

export type DropdownList = {
  id: string;
  name: string;
  options: { value: string; color?: CellColor }[];
};

// Filter, conditional-format and merge shapes are refined by the tasks that use them;
// JSON values keep those changes from needing another migration.
export type TableSettings = {
  name?: string;
  tableId?: string;
  headerRow?: boolean;
  striped?: boolean;
  stylePreset?: string;
  lists?: DropdownList[];
  columnTypes?: Record<string, { type: CellType; listId?: string }>;
  hiddenRows?: number[];
  hiddenCols?: number[];
  filterOn?: boolean;
  filters?: Record<string, { values?: string[]; contains?: string }>;
  // Rows the last applied filter hid; edits don't change it until a filter is reapplied.
  filteredRows?: number[];
  conditional?: unknown[];
  merges?: { c0: number; r0: number; c1: number; r1: number }[];
};

export const DEFAULT_FONT_SIZE = 13;
export const FONT_SIZES = [10, 11, 12, 13, 14, 16, 18, 20, 24, 32];

export function isCellColor(value: unknown): value is CellColor {
  return typeof value === "string" && (/^note-\d+$/.test(value) || /^#[0-9a-fA-F]{6}$/.test(value));
}

// The CSS color for a stored color; a palette slot follows the theme through its variable.
export function cssColor(color: CellColor): string {
  return color.startsWith("#") ? color : `var(--${color})`;
}

// Each preset is built on one note-palette slot, so it follows the theme.
export const TABLE_PRESETS = [
  { id: "note-1", label: "Palette 1" },
  { id: "note-2", label: "Palette 2" },
  { id: "note-3", label: "Palette 3" },
  { id: "note-4", label: "Palette 4" },
  { id: "note-5", label: "Palette 5" },
] as const;

export type TablePreset = (typeof TABLE_PRESETS)[number];

export function presetFor(id: string | undefined): TablePreset {
  return TABLE_PRESETS.find((p) => p.id === id) ?? TABLE_PRESETS[0];
}

// A missing slot falls back to the muted color rather than leaving the fill transparent.
function tint(presetId: string, percent: number): string {
  const base = `var(--${presetId}, var(--muted))`;
  return percent >= 100 ? base : `color-mix(in srgb, ${base} ${percent}%, transparent)`;
}

export const presetColors = (id: string | undefined) => {
  const { id: slot } = presetFor(id);
  return { header: tint(slot, 100), stripeA: tint(slot, 28), stripeB: tint(slot, 10) };
};

// The table-level look of a row; a cell's own style always overrides it. A merged cell
// is resolved with its top-left row.
export function tableStyleFor(
  settings: Pick<TableSettings, "headerRow" | "striped" | "stylePreset">,
  row: number,
): { fill?: string; bold?: boolean } {
  const colors = presetColors(settings.stylePreset);
  if (settings.headerRow && row === 0) return { fill: colors.header, bold: true };
  if (settings.striped) return { fill: row % 2 === 1 ? colors.stripeA : colors.stripeB };
  return {};
}

// A patch value of undefined removes the field, so cells keep only non-default fields.
export type StylePatch = { [K in keyof CellStyle]?: CellStyle[K] | undefined };

export function patchStyles(
  styles: Record<string, CellStyle>,
  ranges: Range[],
  patch: StylePatch,
): Record<string, CellStyle> {
  const next = { ...styles };
  for (const r of ranges) {
    for (let row = r.r0; row <= r.r1; row++) {
      for (let col = r.c0; col <= r.c1; col++) {
        const key = cellKey(col, row);
        const merged: Record<string, unknown> = { ...next[key], ...patch };
        for (const field of Object.keys(merged)) {
          if (merged[field] === undefined) delete merged[field];
        }
        if (Object.keys(merged).length === 0) delete next[key];
        else next[key] = merged as CellStyle;
      }
    }
  }
  return next;
}

export type BorderMode = "all" | "outside" | "thick-outside" | "none";
type Side = "top" | "right" | "bottom" | "left";

// Each shared edge is written on both cells that touch it, so it is drawn once and a later
// change to either side wins cleanly.
export function applyBorders(
  styles: Record<string, CellStyle>,
  ranges: Range[],
  mode: BorderMode,
  cols: number,
  rows: number,
): Record<string, CellStyle> {
  const next = { ...styles };
  const setSide = (col: number, row: number, side: Side, value: BorderStyle | undefined) => {
    if (col < 0 || row < 0 || col >= cols || row >= rows) return;
    const key = cellKey(col, row);
    const border = { ...next[key]?.border, [side]: value };
    if (value === undefined) delete border[side];
    const merged: CellStyle = { ...next[key] };
    if (Object.keys(border).length) merged.border = border;
    else delete merged.border;
    if (Object.keys(merged).length) next[key] = merged;
    else delete next[key];
  };
  const edge = (col: number, row: number, side: Side, value: BorderStyle | undefined) => {
    setSide(col, row, side, value);
    if (side === "top") setSide(col, row - 1, "bottom", value);
    else if (side === "bottom") setSide(col, row + 1, "top", value);
    else if (side === "left") setSide(col - 1, row, "right", value);
    else setSide(col + 1, row, "left", value);
  };
  const value: BorderStyle | undefined = mode === "none" ? undefined : mode === "thick-outside" ? "thick" : "thin";
  for (const r of ranges) {
    for (let row = r.r0; row <= r.r1; row++) {
      for (let col = r.c0; col <= r.c1; col++) {
        const sides: [Side, boolean][] = [
          ["top", row === r.r0],
          ["bottom", row === r.r1],
          ["left", col === r.c0],
          ["right", col === r.c1],
        ];
        for (const [side, outer] of sides) {
          if (mode === "all" || mode === "none" || outer) edge(col, row, side, value);
        }
      }
    }
  }
  return next;
}
