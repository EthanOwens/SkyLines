// Dropdown option lists: edits that keep the cells holding an option in step. Imported by bare Node
// in scripts/, so: relative imports with a .ts extension, no "@/" aliases, erasable TypeScript only.

import { resolveCellType, type ColumnTypes } from "./cellType.ts";
import { parseCellKey } from "./formula.ts";
import type { CellColor, CellStyle, DropdownList } from "./styles.ts";

export type ListOption = DropdownList["options"][number];

const PALETTE_SLOTS = 5;

export const defaultOptionColor = (index: number): CellColor => `note-${(index % PALETTE_SLOTS) + 1}`;

export function makeList(id: string, name: string, labels: string[]): DropdownList {
  return { id, name, options: labels.map((value, i) => ({ value, color: defaultOptionColor(i) })) };
}

export const findList = (lists: readonly DropdownList[] | undefined, id: string | undefined) =>
  id ? lists?.find((l) => l.id === id) : undefined;

// The option a cell's text names exactly; anything else is shown as plain text.
export const optionFor = (list: DropdownList | undefined, text: string) =>
  text === "" ? undefined : list?.options.find((o) => o.value === text);

// The list of a dropdown cell, from its own style or else its column.
export function cellListId(
  style: CellStyle | undefined,
  columnTypes: ColumnTypes | undefined,
  headerRow: boolean | undefined,
  col: number,
  row: number,
): string | undefined {
  if (resolveCellType(style, columnTypes, headerRow, col, row) !== "dropdown") return undefined;
  return style?.type ? style.listId : columnTypes?.[String(col)]?.listId;
}

// Rebuilds the lists so no undefined value reaches the shape props.
export function cleanLists(lists: readonly DropdownList[] | undefined): DropdownList[] {
  return (lists ?? []).map((l) => ({
    id: l.id,
    name: l.name,
    options: l.options.map((o) => (o.color ? { value: o.value, color: o.color } : { value: o.value })),
  }));
}

export const replaceList = (lists: readonly DropdownList[], next: DropdownList) =>
  lists.map((l) => (l.id === next.id ? next : l));

export function uniqueLabel(list: DropdownList, base: string): string {
  const taken = new Set(list.options.map((o) => o.value));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export function addOption(list: DropdownList): DropdownList {
  const value = uniqueLabel(list, `Option ${list.options.length + 1}`);
  return { ...list, options: [...list.options, { value, color: defaultOptionColor(list.options.length) }] };
}

export function removeOption(list: DropdownList, index: number): DropdownList {
  return { ...list, options: list.options.filter((_, i) => i !== index) };
}

export function moveOption(list: DropdownList, index: number, delta: -1 | 1): DropdownList {
  const to = index + delta;
  if (to < 0 || to >= list.options.length) return list;
  const options = [...list.options];
  [options[index], options[to]] = [options[to], options[index]];
  return { ...list, options };
}

export function recolorOption(list: DropdownList, index: number, color: CellColor | undefined): DropdownList {
  const options = list.options.map((o, i) => (i === index ? (color ? { value: o.value, color } : { value: o.value }) : o));
  return { ...list, options };
}

// A blank or duplicate label is refused (null).
export function renameOption(
  list: DropdownList,
  index: number,
  label: string,
): { list: DropdownList; from: string; to: string } | null {
  const to = label.trim();
  const from = list.options[index]?.value;
  if (from === undefined || to === "" || to === from || list.options.some((o) => o.value === to)) return null;
  const options = list.options.map((o, i) => (i === index ? { ...o, value: to } : o));
  return { list: { ...list, options }, from, to };
}

// Every dropdown cell on `listId` holding `from` now holds `to`.
export function renameInCells(
  cells: Record<string, string>,
  styles: Record<string, CellStyle>,
  columnTypes: ColumnTypes | undefined,
  headerRow: boolean | undefined,
  listId: string,
  from: string,
  to: string,
): Record<string, string> {
  const next = { ...cells };
  for (const [key, value] of Object.entries(cells)) {
    if (value !== from) continue;
    const pos = parseCellKey(key);
    if (pos && cellListId(styles[key], columnTypes, headerRow, pos.col, pos.row) === listId) next[key] = to;
  }
  return next;
}

// Removes a list: cells and columns that used it become normal text, keeping their values.
export function dropListReferences(
  styles: Record<string, CellStyle>,
  columnTypes: ColumnTypes | undefined,
  listId: string,
): { styles: Record<string, CellStyle>; columnTypes: ColumnTypes } {
  const nextStyles: Record<string, CellStyle> = {};
  for (const [key, style] of Object.entries(styles)) {
    if (style.listId !== listId) {
      nextStyles[key] = style;
      continue;
    }
    const { type: _type, listId: _listId, ...rest } = style;
    if (Object.keys(rest).length) nextStyles[key] = rest;
  }
  const nextTypes: ColumnTypes = {};
  for (const [col, entry] of Object.entries(columnTypes ?? {})) {
    if (entry.listId !== listId) nextTypes[col] = entry;
  }
  return { styles: nextStyles, columnTypes: nextTypes };
}
