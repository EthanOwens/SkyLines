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
  filters?: Record<string, unknown>;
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
