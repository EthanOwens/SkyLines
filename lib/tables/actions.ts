// Table mutations that take the tldraw editor and a shape id, so the table UI and the
// ribbon share them. Each one is a single undoable history step.

import { createShapeId, type Editor, type TLShapeId } from "@tldraw/tldraw";
import type { TableShape } from "@/components/canvas/TableShape";
import { useAppStore } from "@/stores/appStore";
import { applyCellType, cellDisplay, cleanColumnTypes, resolveCellType, toggledCheckbox, type ColumnTypes } from "./cellType.ts";
import { pasteOffset, type ClipBlock } from "./clipboard.ts";
import { cleanRules, parseRules, type ConditionalRule } from "./conditional.ts";
import { fillRange, fillTarget, type FillPlan } from "./fill.ts";
import { csvFileName, parseCsv, toCsv } from "./csv.ts";
import { cellKey, shiftFormula } from "./formula.ts";
import { isTableNameTaken, persistLegacyIdentities, rewriteReferrers } from "./index.ts";
import { tableIdsIn } from "./formula.ts";
import { toStoredFormula } from "./tableRefs.ts";
import {
  DEFAULT_COL_WIDTH,
  DEFAULT_ROW_HEIGHT,
  MAX_COLUMNS,
  MAX_ROWS,
  deleteLines,
  getCellDisplay,
  insertLines,
  span,
  withSize,
  type Axis,
  type Grid,
  type GridWithSize,
  type LineOp,
  type Pos,
  type Range,
} from "./grid.ts";
import { decimalsPatch } from "./format.ts";
import { FIRST_FILTER_ROW, cleanFilters, filteredRows, withColumnFilter, type ColumnFilter, type Filters } from "./filter.ts";
import { setHidden } from "./hidden.ts";
import { sortRowsBy, type SortDir } from "./sort.ts";
import { cellLinkTarget } from "./link.ts";
import { cleanLists, dropListReferences, renameInCells, renameOption, replaceList } from "./lists.ts";
import { addMerge, expandToMerges, hasHiddenContent, mergeAt, mergeTarget, removeMergesIn, type Merge } from "./merges.ts";
import { applyBorders, patchStyles, type BorderMode, type CellStyle, type CellType, type DropdownList, type StylePatch, type TableSettings } from "./styles.ts";

// The grid helpers track merges and conditional rules next to the sizes and cells; they live in settings.
export function gridOf(props: TableShape["props"]): Grid {
  return {
    ...props,
    tableId: props.settings.tableId,
    merges: props.settings.merges ?? [],
    conditional: parseRules(props.settings.conditional),
    columnTypes: props.settings.columnTypes ?? {},
    hiddenRows: props.settings.hiddenRows ?? [],
    hiddenCols: props.settings.hiddenCols ?? [],
    filters: cleanFilters(props.settings.filters),
    filteredRows: props.settings.filteredRows ?? [],
  };
}

function settingsWith(
  settings: TableShape["props"]["settings"],
  patch: {
    merges?: Merge[];
    conditional?: ConditionalRule[];
    columnTypes?: ColumnTypes;
    lists?: DropdownList[];
    hiddenRows?: number[];
    hiddenCols?: number[];
    filters?: Filters;
    filteredRows?: number[];
    filterOn?: boolean;
  },
) {
  const next: Record<string, unknown> = { ...settings };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const filled = typeof value === "boolean" ? value : Array.isArray(value) ? value.length : Object.keys(value).length;
    if (filled) next[key] = value;
    else delete next[key];
  }
  return next as TableShape["props"]["settings"];
}

function settingsWithMerges(settings: TableShape["props"]["settings"], merges: Merge[]) {
  return settingsWith(settings, { merges });
}

// `ops` are the line edits that produced `next`; formulas in other tables that refer to this one follow them.
export function applyGrid(editor: Editor, shapeId: TLShapeId, next: GridWithSize, label: string, ops: LineOp[] = []) {
  const { tableId, merges, conditional, columnTypes, hiddenRows, hiddenCols, filters, filteredRows, ...props } = next;
  const latest = editor.getShape<TableShape>(shapeId);
  editor.markHistoryStoppingPoint(label);
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: latest ? { ...props, settings: settingsWith(latest.props.settings, { merges, conditional, columnTypes, hiddenRows, hiddenCols, filters, filteredRows }) } : props,
  });
  const id = latest?.props.settings.tableId;
  if (id && ops.length) {
    rewriteReferrers(editor, id, ops).catch((e) => notifyTable(shapeId, e instanceof Error ? e.message : "Couldn't update references on other pages"));
  }
}

export function setCellValue(editor: Editor, shapeId: TLShapeId, pos: Pos, value: string) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const key = cellKey(pos.col, pos.row);
  const previous = latest.props.cells[key] ?? "";
  // The editor shows table names; the cell keeps their ids.
  value = toStoredFormula(value);
  if (previous === value) return;
  const next = { ...latest.props.cells };
  if (value === "") delete next[key];
  else next[key] = value;
  editor.markHistoryStoppingPoint("edit table cell");
  editor.updateShape<TableShape>({ id: shapeId, type: "table", props: { cells: next } });
  const referenced = tableIdsIn(value);
  if (referenced.length) {
    persistLegacyIdentities(referenced).catch((e) => notifyTable(shapeId, e instanceof Error ? e.message : "Couldn't save the referenced table"));
  }
}

// A cut also takes the cells' styles (withStyles); Delete keeps them.
export function clearRanges(editor: Editor, shapeId: TLShapeId, targets: Range[], withStyles = false) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const next = { ...latest.props.cells };
  const styles = { ...latest.props.styles };
  for (const target of targets) {
    for (let r = target.r0; r <= target.r1; r++) {
      for (let c = target.c0; c <= target.c1; c++) {
        delete next[cellKey(c, r)];
        if (withStyles) delete styles[cellKey(c, r)];
      }
    }
  }
  const cellsChanged = Object.keys(next).length !== Object.keys(latest.props.cells).length;
  const stylesChanged = Object.keys(styles).length !== Object.keys(latest.props.styles).length;
  if (!cellsChanged && !stylesChanged) return;
  editor.markHistoryStoppingPoint(withStyles ? "cut table cells" : "clear table cells");
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: stylesChanged ? { cells: next, styles } : { cells: next },
  });
}

// Inserts one line before index `at`, or after the last line for "end".
export function insertLine(editor: Editor, shapeId: TLShapeId, axis: Axis, at: number | "end") {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const size = axis === "col" ? latest.props.colWidths.length : latest.props.rowHeights.length;
  const index = at === "end" ? size : at;
  applyGrid(editor, shapeId, insertLines(gridOf(latest.props), axis, index, 1), `insert table ${axis}`, [
    { kind: "insert", axis, at: index, count: 1 },
  ]);
}

// Returns false when nothing was deleted (it would remove every line).
export function deleteLinesAt(editor: Editor, shapeId: TLShapeId, axis: Axis, indices: number[]) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return false;
  const size = axis === "col" ? latest.props.colWidths.length : latest.props.rowHeights.length;
  if (indices.length >= size) return false;
  // Contiguous groups, deleted from the end so earlier indices stay valid.
  const groups: [number, number][] = [];
  for (const i of indices) {
    const last = groups[groups.length - 1];
    if (last && last[1] === i - 1) last[1] = i;
    else groups.push([i, i]);
  }
  let grid: Grid = gridOf(latest.props);
  const ops: LineOp[] = [];
  for (const [start, end] of groups.reverse()) {
    const next = deleteLines(grid, axis, start, end);
    if (!next) return false;
    grid = next;
    ops.push({ kind: "delete", axis, start, end });
  }
  applyGrid(editor, shapeId, withSize(grid), `delete table ${axis}`, ops);
  return true;
}

// Pastes a block with its top-left at `origin`, growing the grid as needed, as one undo step.
// Returns the pasted range, or null when the table is gone.
// Formulas shift only for SkyLines HTML that was copied (not cut); other sources paste as is.
export function pasteBlock(editor: Editor, shapeId: TLShapeId, block: ClipBlock, origin: Pos): Range | null {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest || !block.rows.length) return null;
  const { dRows, dCols } = pasteOffset(block.source, origin);
  const blockCols = Math.max(1, ...block.rows.map((line) => line.length));
  const needCols = Math.min(MAX_COLUMNS, origin.col + blockCols);
  const needRows = Math.min(MAX_ROWS, origin.row + block.rows.length);
  let grid: Grid = gridOf(latest.props);
  if (needCols > grid.colWidths.length) {
    grid = insertLines(grid, "col", grid.colWidths.length, needCols - grid.colWidths.length);
  }
  if (needRows > grid.rowHeights.length) {
    grid = insertLines(grid, "row", grid.rowHeights.length, needRows - grid.rowHeights.length);
  }
  const next = { ...grid.cells };
  const styles = { ...grid.styles };
  block.rows.forEach((line, dr) => {
    line.forEach(({ raw, style }, dc) => {
      const c = origin.col + dc;
      const r = origin.row + dr;
      if (c >= MAX_COLUMNS || r >= MAX_ROWS) return;
      const key = cellKey(c, r);
      if (raw === "") delete next[key];
      else next[key] = shiftFormula(raw, dRows, dCols);
      if (block.styled) {
        if (style) styles[key] = style;
        else delete styles[key];
      }
    });
  });
  // One applyGrid update, so styles and values undo together.
  applyGrid(editor, shapeId, withSize({ ...grid, cells: next, styles }), "paste into table");
  return {
    c0: origin.col,
    r0: origin.row,
    c1: Math.min(MAX_COLUMNS - 1, origin.col + blockCols - 1),
    r1: Math.min(MAX_ROWS - 1, origin.row + block.rows.length - 1),
  };
}

// Extends `source` along the plan's axis as one undo step, growing the grid within its limits.
// Hidden and filtered lines are skipped and don't use up the series. Returns the source plus
// the filled cells, or null when nothing was filled (merges in the way, or no visible target).
export function fillSelection(editor: Editor, shapeId: TLShapeId, source: Range, plan: FillPlan, copyOnly: boolean): Range | null {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return null;
  const { settings } = latest.props;
  const horizontal = plan.axis === "col";
  const limit = (horizontal ? MAX_COLUMNS : MAX_ROWS) - 1;
  const target = fillTarget(source, plan, limit);
  if (target.c0 > target.c1 || target.r0 > target.r1) return null;
  const covered = { c0: Math.min(source.c0, target.c0), c1: Math.max(source.c1, target.c1), r0: Math.min(source.r0, target.r0), r1: Math.max(source.r1, target.r1) };
  if ((settings.merges ?? []).some((m) => m.c0 <= covered.c1 && m.c1 >= covered.c0 && m.r0 <= covered.r1 && m.r1 >= covered.r0)) {
    notifyTable(shapeId, "Can't fill across merged cells. Unmerge them first.");
    return null;
  }
  let grid: Grid = gridOf(latest.props);
  const size = horizontal ? grid.colWidths.length : grid.rowHeights.length;
  const need = (horizontal ? target.c1 : target.r1) + 1;
  if (need > size) grid = insertLines(grid, plan.axis, size, need - size);
  const hidden = new Set(horizontal ? settings.hiddenCols ?? [] : [...(settings.hiddenRows ?? []), ...(settings.filteredRows ?? [])]);
  const visible = (from: number, to: number) => span(from, to).filter((i) => !hidden.has(i));
  const [s0, s1] = horizontal ? [source.c0, source.c1] : [source.r0, source.r1];
  const [t0, t1] = horizontal ? [target.c0, target.c1] : [target.r0, target.r1];
  const sourceLines = visible(s0, s1);
  const targetLines = plan.reverse ? visible(t0, t1).reverse() : visible(t0, t1);
  if (!sourceLines.length || !targetLines.length) return null;
  const { cells, styles } = fillRange({
    cells: grid.cells,
    styles: grid.styles,
    source,
    axis: plan.axis,
    reverse: plan.reverse,
    sourceLines,
    targetLines,
    copyOnly,
  });
  applyGrid(editor, shapeId, withSize({ ...grid, cells, styles }), "fill table cells");
  return covered;
}

// The store's selection for this table, clamped to the grid, as ranges. Null when another
// table (or none) owns it.
export function selectionFor(editor: Editor, shapeId: TLShapeId) {
  const table = useAppStore.getState().activeTable;
  const shape = editor.getShape<TableShape>(shapeId);
  if (!table || table.shapeId !== shapeId || !shape) return null;
  const cols = shape.props.colWidths.length;
  const rows = shape.props.rowHeights.length;
  const clamp = (p: Pos): Pos => ({
    col: Math.max(0, Math.min(cols - 1, p.col)),
    row: Math.max(0, Math.min(rows - 1, p.row)),
  });
  const merges = shape.props.settings.merges ?? [];
  const clamped = clamp(table.anchor);
  const anchorMerge = mergeAt(merges, clamped.col, clamped.row);
  const anchor = anchorMerge ? { col: anchorMerge.c0, row: anchorMerge.r0 } : clamped;
  const focus = clamp(table.focus);
  const range = expandToMerges(merges, {
    c0: Math.min(anchor.col, focus.col),
    c1: Math.max(anchor.col, focus.col),
    r0: Math.min(anchor.row, focus.row),
    r1: Math.max(anchor.row, focus.row),
  });
  const ranges = table.multi ? [...table.multi.ranges, range] : [range];
  return { table, anchor, focus, range, ranges, cols, rows, merges };
}

export function selectedIndices(ranges: Range[], axis: Axis) {
  return [...new Set(ranges.flatMap((r) => (axis === "col" ? span(r.c0, r.c1) : span(r.r0, r.r1))))].sort(
    (a, b) => a - b,
  );
}

// Inserts a line before or after the selected lines. Inserting before shifts the selection
// so it stays on the same cells.
export function insertAtSelection(editor: Editor, shapeId: TLShapeId, axis: Axis, after: boolean) {
  const sel = selectionFor(editor, shapeId);
  if (!sel) return;
  const lo = axis === "col" ? sel.range.c0 : sel.range.r0;
  const hi = axis === "col" ? sel.range.c1 : sel.range.r1;
  insertLine(editor, shapeId, axis, after ? hi + 1 : lo);
  if (after) return;
  const shift = (p: Pos): Pos => (axis === "col" ? { ...p, col: p.col + 1 } : { ...p, row: p.row + 1 });
  useAppStore.getState().setActiveTable({ ...sel.table, anchor: shift(sel.anchor), focus: shift(sel.focus) });
}

export function deleteAtSelection(editor: Editor, shapeId: TLShapeId, axis: Axis) {
  const sel = selectionFor(editor, shapeId);
  if (!sel || !deleteLinesAt(editor, shapeId, axis, selectedIndices(sel.ranges, axis))) return;
  useAppStore.getState().setActiveTable({ ...sel.table, multi: null });
}

export function clearSelection(editor: Editor, shapeId: TLShapeId) {
  const sel = selectionFor(editor, shapeId);
  if (sel) clearRanges(editor, shapeId, sel.ranges);
}

// Applies the patch to every selected cell as one undo step.
export function applyStyle(editor: Editor, shapeId: TLShapeId, patch: StylePatch) {
  const sel = selectionFor(editor, shapeId);
  const latest = editor.getShape<TableShape>(shapeId);
  if (!sel || !latest) return;
  editor.markHistoryStoppingPoint("style table cells");
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: { styles: patchStyles(latest.props.styles, sel.ranges, patch) },
  });
}

// Links every selected cell, or unlinks them with undefined. One undo step.
export function setCellLink(editor: Editor, shapeId: TLShapeId, link: string | undefined) {
  applyStyle(editor, shapeId, { link });
}

// The comment belongs to the anchor cell alone. One undo step.
export function setCellComment(editor: Editor, shapeId: TLShapeId, comment: string | undefined) {
  const sel = selectionFor(editor, shapeId);
  const latest = editor.getShape<TableShape>(shapeId);
  if (!sel || !latest) return;
  const { col, row } = sel.anchor;
  editor.markHistoryStoppingPoint("table cell comment");
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: { styles: patchStyles(latest.props.styles, [{ c0: col, c1: col, r0: row, r1: row }], { comment }) },
  });
}

// The event lets a test see the follow without a browser opening.
export async function followCellLink(link: string | undefined) {
  const target = cellLinkTarget(link);
  if (!target) return;
  window.dispatchEvent(new CustomEvent("table-cell-link-follow", { detail: { link } }));
  const { openReference, openWebLink } = await import("@/lib/references/navigate");
  if (target.kind === "reference") await openReference(target.reference);
  else await openWebLink(target.href);
}

// Replaces the conditional formatting rules. One undo step.
export function setConditionalRules(editor: Editor, shapeId: TLShapeId, rules: ConditionalRule[]) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  editor.markHistoryStoppingPoint("conditional formatting");
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: { settings: settingsWith(latest.props.settings, { conditional: cleanRules(rules) }) },
  });
}

// Renames the table. Refused when the name is empty or another table already has it.
export function setTableName(editor: Editor, shapeId: TLShapeId, name: string): "ok" | "empty" | "taken" {
  const latest = editor.getShape<TableShape>(shapeId);
  const trimmed = name.trim();
  if (!latest) return "ok";
  if (!trimmed) return "empty";
  if (isTableNameTaken(editor, trimmed, shapeId)) return "taken";
  if (trimmed === latest.props.settings.name) return "ok";
  editor.markHistoryStoppingPoint("rename table");
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: { settings: { ...latest.props.settings, name: trimmed } },
  });
  return "ok";
}

// Table-level settings; an undefined or false value removes the key. One undo step.
export function setTableStyle(
  editor: Editor,
  shapeId: TLShapeId,
  patch: Partial<Pick<TableSettings, "headerRow" | "striped" | "stylePreset">>,
) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const settings: Record<string, unknown> = { ...latest.props.settings, ...patch };
  for (const key of Object.keys(settings)) {
    if (settings[key] === undefined || settings[key] === false) delete settings[key];
  }
  editor.markHistoryStoppingPoint("style table");
  editor.updateShape<TableShape>({ id: shapeId, type: "table", props: { settings } });
}

// The anchor cell's style, which the ribbon buttons reflect.
export function anchorStyle(editor: Editor, shapeId: TLShapeId): CellStyle {
  const sel = selectionFor(editor, shapeId);
  const latest = editor.getShape<TableShape>(shapeId);
  return (sel && latest?.props.styles[cellKey(sel.anchor.col, sel.anchor.row)]) || {};
}

export function toggleStyle(editor: Editor, shapeId: TLShapeId, field: "bold" | "italic" | "strike") {
  applyStyle(editor, shapeId, { [field]: anchorStyle(editor, shapeId)[field] ? undefined : true });
}

export function toggleWrap(editor: Editor, shapeId: TLShapeId) {
  applyStyle(editor, shapeId, { wrap: anchorStyle(editor, shapeId).wrap ? undefined : true });
}

// Gives the selection a cell type; whole-column selections set the column's type. One undo step.
export function setCellType(editor: Editor, shapeId: TLShapeId, type: CellType, listId?: string) {
  const sel = selectionFor(editor, shapeId);
  const latest = editor.getShape<TableShape>(shapeId);
  if (!sel || !latest) return;
  const { settings } = latest.props;
  const next = applyCellType(latest.props.styles, settings.columnTypes, sel.ranges, type, sel.rows, settings.headerRow, listId);
  editor.markHistoryStoppingPoint("table cell type");
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: { styles: next.styles, settings: settingsWith(settings, { columnTypes: next.columnTypes }) },
  });
}

// Replaces the dropdown lists. One undo step.
export function setLists(editor: Editor, shapeId: TLShapeId, lists: DropdownList[], label = "dropdown lists") {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  editor.markHistoryStoppingPoint(label);
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: { settings: settingsWith(latest.props.settings, { lists: cleanLists(lists) }) },
  });
}

// Renames an option and the cells holding it in one step. False when the label is refused.
export function renameListOption(editor: Editor, shapeId: TLShapeId, listId: string, index: number, label: string) {
  const latest = editor.getShape<TableShape>(shapeId);
  const list = latest?.props.settings.lists?.find((l) => l.id === listId);
  if (!latest || !list) return false;
  const renamed = renameOption(list, index, label);
  if (!renamed) return false;
  const { settings, cells, styles } = latest.props;
  editor.markHistoryStoppingPoint("rename dropdown option");
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: {
      cells: renameInCells(cells, styles, settings.columnTypes, settings.headerRow, listId, renamed.from, renamed.to),
      settings: settingsWith(settings, { lists: cleanLists(replaceList(settings.lists ?? [], renamed.list)) }),
    },
  });
  return true;
}

// Deletes a list; the cells that used it keep their text as normal cells.
export function deleteList(editor: Editor, shapeId: TLShapeId, listId: string) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const { settings, styles } = latest.props;
  const dropped = dropListReferences(styles, settings.columnTypes, listId);
  editor.markHistoryStoppingPoint("delete dropdown list");
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: {
      styles: dropped.styles,
      settings: settingsWith(settings, {
        lists: cleanLists(settings.lists?.filter((l) => l.id !== listId)),
        columnTypes: cleanColumnTypes(dropped.columnTypes),
      }),
    },
  });
}

// Sets every given cell to the opposite of `from`'s displayed state. One undo step.
export function toggleCheckboxes(editor: Editor, shapeId: TLShapeId, keys: string[], fromDisplay: string) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest || !keys.length) return;
  const value = toggledCheckbox(fromDisplay);
  const cells = { ...latest.props.cells };
  for (const key of keys) cells[key] = value;
  editor.markHistoryStoppingPoint("toggle checkbox");
  editor.updateShape<TableShape>({ id: shapeId, type: "table", props: { cells } });
}

export function setNumberFormat(editor: Editor, shapeId: TLShapeId, numFmt: string) {
  applyStyle(editor, shapeId, { numFmt: numFmt === "general" ? undefined : numFmt, decimals: undefined });
}

// Steps the anchor cell's decimals and gives the whole selection the result.
export function stepDecimals(editor: Editor, shapeId: TLShapeId, delta: 1 | -1) {
  const sel = selectionFor(editor, shapeId);
  const latest = editor.getShape<TableShape>(shapeId);
  if (!sel || !latest) return;
  const { cells, colWidths, rowHeights, settings } = latest.props;
  const display = getCellDisplay(cells, colWidths.length, rowHeights.length, settings.tableId)(cellKey(sel.anchor.col, sel.anchor.row));
  const patch = decimalsPatch(anchorStyle(editor, shapeId), display, delta);
  if (patch) applyStyle(editor, shapeId, patch);
}

export function setBorders(editor: Editor, shapeId: TLShapeId, mode: BorderMode) {
  const sel = selectionFor(editor, shapeId);
  const latest = editor.getShape<TableShape>(shapeId);
  if (!sel || !latest) return;
  editor.markHistoryStoppingPoint("table borders");
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: { styles: applyBorders(latest.props.styles, sel.ranges, mode, sel.cols, sel.rows) },
  });
}

export function performMerge(editor: Editor, shapeId: TLShapeId, range: Range) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const cells = { ...latest.props.cells };
  const styles = { ...latest.props.styles };
  for (let r = range.r0; r <= range.r1; r++) {
    for (let c = range.c0; c <= range.c1; c++) {
      if (c === range.c0 && r === range.r0) continue;
      const key = cellKey(c, r);
      delete cells[key];
      // Covered cells keep only their borders, which the merged cell draws on its edges.
      const border = styles[key]?.border;
      if (border) styles[key] = { border };
      else delete styles[key];
    }
  }
  const merges = addMerge(latest.props.settings.merges ?? [], range);
  editor.markHistoryStoppingPoint("merge table cells");
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: { cells, styles, settings: settingsWithMerges(latest.props.settings, merges) },
  });
  const table = useAppStore.getState().activeTable;
  if (table?.shapeId === shapeId) {
    const origin = { col: range.c0, row: range.r0 };
    useAppStore.getState().setActiveTable({ ...table, anchor: origin, focus: origin, multi: null });
  }
}

// Merges the selection. When other cells hold content it asks first, through the store.
export function mergeSelection(editor: Editor, shapeId: TLShapeId) {
  const sel = selectionFor(editor, shapeId);
  const latest = editor.getShape<TableShape>(shapeId);
  if (!sel || !latest) return;
  const target = mergeTarget(sel.merges, sel.range);
  if (!target) return;
  if (hasHiddenContent(latest.props.cells, target, cellKey)) {
    useAppStore.getState().setMergeRequest({ shapeId, range: target });
  } else {
    performMerge(editor, shapeId, target);
  }
}

export function unmergeSelection(editor: Editor, shapeId: TLShapeId) {
  const sel = selectionFor(editor, shapeId);
  const latest = editor.getShape<TableShape>(shapeId);
  if (!sel || !latest) return;
  const before = latest.props.settings.merges ?? [];
  const merges = removeMergesIn(before, sel.ranges);
  if (merges.length === before.length) return;
  editor.markHistoryStoppingPoint("unmerge table cells");
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: { settings: settingsWithMerges(latest.props.settings, merges) },
  });
}

// Sorts the selected rows (or every row when one row or less is selected) by the anchor's
// column, keeping the header row in place. Returns false when nothing was sorted.
export function sortSelection(editor: Editor, shapeId: TLShapeId, dir: SortDir, col?: number) {
  const sel = selectionFor(editor, shapeId);
  const latest = editor.getShape<TableShape>(shapeId);
  if (!sel || !latest) return false;
  const { cells, colWidths, rowHeights, settings } = latest.props;
  const several = sel.range.r1 > sel.range.r0;
  let first = several ? sel.range.r0 : 0;
  const last = several ? sel.range.r1 : rowHeights.length - 1;
  if (settings.headerRow && first === 0) first = 1;
  const display = getCellDisplay(cells, colWidths.length, rowHeights.length, settings.tableId);
  const result = sortRowsBy(gridOf(latest.props), first, last, col ?? sel.anchor.col, dir, (c, r) => display(cellKey(c, r)));
  if (!result.ok) {
    if (result.reason === "merges") {
      notifyTable(shapeId, "Can't sort: merged cells cross the rows being sorted. Unmerge them first.");
    }
    return false;
  }
  applyGrid(editor, shapeId, result.grid, `sort table ${dir}`, [
    { kind: "permute", axis: "row", order: result.order, keepRanges: true },
  ]);
  return true;
}

// Notices raised before the shape's component mounted; it shows them on mount.
const pendingNotices = new Map<string, string>();

export function takePendingNotice(shapeId: TLShapeId): string | undefined {
  const title = pendingNotices.get(shapeId);
  pendingNotices.delete(shapeId);
  return title;
}

// Shown by the table's own component, which has access to tldraw's toasts.
export function notifyTable(shapeId: TLShapeId, title: string) {
  window.dispatchEvent(new CustomEvent("table-notice", { detail: { shapeId, title } }));
}

// Hides or unhides lines. Hiding never takes the last visible line.
export function setLinesHidden(editor: Editor, shapeId: TLShapeId, axis: Axis, indices: number[], hide: boolean) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return false;
  const { settings, colWidths, rowHeights } = latest.props;
  const count = axis === "col" ? colWidths.length : rowHeights.length;
  const current = (axis === "col" ? settings.hiddenCols : settings.hiddenRows) ?? [];
  const next = setHidden(current, indices, hide, count);
  if (next.length >= count || next.join() === current.join()) return false;
  const grid = withSize({ ...gridOf(latest.props), ...(axis === "col" ? { hiddenCols: next } : { hiddenRows: next }) });
  editor.markHistoryStoppingPoint(`${hide ? "hide" : "unhide"} table ${axis}`);
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: {
      w: grid.w,
      h: grid.h,
      settings: settingsWith(settings, axis === "col" ? { hiddenCols: next } : { hiddenRows: next }),
    },
  });
  return true;
}

// Stores the filters and re-evaluates every row against them; rows hide until the next apply.
function writeFilters(editor: Editor, shapeId: TLShapeId, filters: Filters, label: string, filterOn?: boolean) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const { cells, colWidths, rowHeights, settings } = latest.props;
  const display = getCellDisplay(cells, colWidths.length, rowHeights.length, settings.tableId);
  const hidden = filteredRows(filters, (c, r) => display(cellKey(c, r)), FIRST_FILTER_ROW, rowHeights.length - 1);
  const patch = { filters, filteredRows: hidden, ...(filterOn === undefined ? {} : { filterOn }) };
  const grid = withSize({ ...gridOf(latest.props), filters, filteredRows: hidden });
  editor.markHistoryStoppingPoint(label);
  editor.updateShape<TableShape>({
    id: shapeId,
    type: "table",
    props: { w: grid.w, h: grid.h, settings: settingsWith(settings, patch) },
  });
}

export function setFilterColumn(editor: Editor, shapeId: TLShapeId, col: number, filter: ColumnFilter | null) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const filters = withColumnFilter(cleanFilters(latest.props.settings.filters), col, filter);
  writeFilters(editor, shapeId, filters, filter ? "filter table column" : "clear table column filter");
}

export function clearAllFilters(editor: Editor, shapeId: TLShapeId) {
  writeFilters(editor, shapeId, {}, "clear table filters");
}

// Turning the filter row off also drops every filter.
export function setFilterOn(editor: Editor, shapeId: TLShapeId, on: boolean) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  writeFilters(editor, shapeId, on ? cleanFilters(latest.props.settings.filters) : {}, on ? "show table filters" : "hide table filters", on);
}

export function tableGridElement(shapeId: TLShapeId) {
  return document.querySelector<HTMLElement>(`[data-table-grid="${shapeId}"]`);
}

export function focusTableGrid(shapeId: TLShapeId) {
  tableGridElement(shapeId)?.focus();
}

// Creates a table from CSV text at the viewport centre, truncated to the table limits.
export function importCsvTable(editor: Editor, text: string): TLShapeId | null {
  const parsed = parseCsv(text);
  if (!parsed.length || !parsed[0].length) return null;
  const rowCount = Math.min(parsed.length, MAX_ROWS);
  const colCount = Math.min(parsed[0].length, MAX_COLUMNS);
  const cells: Record<string, string> = {};
  for (let r = 0; r < rowCount; r++) {
    for (let c = 0; c < colCount; c++) if (parsed[r][c]) cells[cellKey(c, r)] = parsed[r][c];
  }
  const { w, h } = withSize({
    colWidths: Array<number>(colCount).fill(DEFAULT_COL_WIDTH),
    rowHeights: Array<number>(rowCount).fill(DEFAULT_ROW_HEIGHT),
    cells: {},
    styles: {},
  });
  const id = createShapeId();
  const center = editor.getViewportPageBounds().center;
  editor.markHistoryStoppingPoint("import csv");
  editor.createShape<TableShape>({
    id,
    type: "table",
    x: center.x - w / 2,
    y: center.y - h / 2,
    props: {
      w,
      h,
      colWidths: Array<number>(colCount).fill(DEFAULT_COL_WIDTH),
      rowHeights: Array<number>(rowCount).fill(DEFAULT_ROW_HEIGHT),
      cells,
      styles: {},
      settings: {},
    },
  });
  editor.select(id);
  if (rowCount < parsed.length || colCount < parsed[0].length) {
    pendingNotices.set(id, `Imported only the first ${rowCount} rows and ${colCount} columns; the rest was dropped.`);
  }
  return id;
}

// The shown rows and columns as CSV, with each cell's displayed value. Hidden and filtered-out
// lines are left out, like copy.
export function tableToCsv(props: TableShape["props"]): string {
  const { cells, styles, colWidths, rowHeights, settings } = props;
  const display = getCellDisplay(cells, colWidths.length, rowHeights.length, settings.tableId);
  const hiddenRows = new Set([...(settings.hiddenRows ?? []), ...(settings.filteredRows ?? [])]);
  const hiddenCols = new Set(settings.hiddenCols ?? []);
  const merges = settings.merges ?? [];
  const rows: string[][] = [];
  for (let r = 0; r < rowHeights.length; r++) {
    if (hiddenRows.has(r)) continue;
    const row: string[] = [];
    for (let c = 0; c < colWidths.length; c++) {
      if (hiddenCols.has(c)) continue;
      const key = cellKey(c, r);
      const m = mergeAt(merges, c, r);
      const raw = m && (m.c0 !== c || m.r0 !== r) ? "" : (cells[key] ?? "");
      const type = resolveCellType(styles[key], settings.columnTypes, settings.headerRow, c, r);
      row.push(raw === "" ? "" : cellDisplay(raw, display(key), styles[key], type));
    }
    rows.push(row);
  }
  return toCsv(rows);
}

export async function exportCsvTable(editor: Editor, shapeId: TLShapeId) {
  const shape = editor.getShape<TableShape>(shapeId);
  if (!shape) return;
  try {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({
      defaultPath: csvFileName(shape.props.settings.name),
      filters: [{ name: "CSV", extensions: ["csv"] }],
    });
    if (!path) return;
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    // The BOM lets Excel read non-ASCII text as UTF-8.
    await writeTextFile(path, "﻿" + tableToCsv(shape.props));
  } catch (err) {
    console.error("CSV export failed", err);
    notifyTable(shapeId, `Couldn't export CSV: ${err instanceof Error ? err.message : String(err)}`);
  }
}
