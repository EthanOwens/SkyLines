// Table mutations that take the tldraw editor and a shape id, so the table UI and the
// ribbon share them. Each one is a single undoable history step.

import type { Editor, TLShapeId } from "@tldraw/tldraw";
import type { TableShape } from "@/components/canvas/TableShape";
import { cellKey } from "./formula.ts";
import {
  MAX_COLUMNS,
  MAX_ROWS,
  deleteLines,
  insertLines,
  parseTsv,
  withSize,
  type Axis,
  type Grid,
  type GridWithSize,
  type Pos,
  type Range,
} from "./grid.ts";

export function applyGrid(editor: Editor, shapeId: TLShapeId, next: GridWithSize, label: string) {
  editor.markHistoryStoppingPoint(label);
  editor.updateShape<TableShape>({ id: shapeId, type: "table", props: next });
}

export function setCellValue(editor: Editor, shapeId: TLShapeId, pos: Pos, value: string) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const key = cellKey(pos.col, pos.row);
  const previous = latest.props.cells[key] ?? "";
  if (previous === value) return;
  const next = { ...latest.props.cells };
  if (value === "") delete next[key];
  else next[key] = value;
  editor.markHistoryStoppingPoint("edit table cell");
  editor.updateShape<TableShape>({ id: shapeId, type: "table", props: { cells: next } });
}

export function clearRanges(editor: Editor, shapeId: TLShapeId, targets: Range[]) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const next = { ...latest.props.cells };
  for (const target of targets) {
    for (let r = target.r0; r <= target.r1; r++) {
      for (let c = target.c0; c <= target.c1; c++) delete next[cellKey(c, r)];
    }
  }
  if (Object.keys(next).length === Object.keys(latest.props.cells).length) return;
  editor.markHistoryStoppingPoint("clear table cells");
  editor.updateShape<TableShape>({ id: shapeId, type: "table", props: { cells: next } });
}

// Inserts one line before index `at`, or after the last line for "end".
export function insertLine(editor: Editor, shapeId: TLShapeId, axis: Axis, at: number | "end") {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const size = axis === "col" ? latest.props.colWidths.length : latest.props.rowHeights.length;
  applyGrid(editor, shapeId, insertLines(latest.props, axis, at === "end" ? size : at, 1), `insert table ${axis}`);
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
  let grid: Grid = latest.props;
  for (const [start, end] of groups.reverse()) {
    const next = deleteLines(grid, axis, start, end);
    if (!next) return false;
    grid = next;
  }
  applyGrid(editor, shapeId, withSize(grid), `delete table ${axis}`);
  return true;
}

// Pastes parsed text with its top-left at `origin`, growing the grid as needed.
// Returns the pasted range, or null when the table is gone.
export function pasteText(editor: Editor, shapeId: TLShapeId, text: string, origin: Pos): Range | null {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return null;
  const block = parseTsv(text);
  const blockCols = Math.max(...block.map((line) => line.length));
  const needCols = Math.min(MAX_COLUMNS, origin.col + blockCols);
  const needRows = Math.min(MAX_ROWS, origin.row + block.length);
  let grid: Grid = latest.props;
  if (needCols > grid.colWidths.length) {
    grid = insertLines(grid, "col", grid.colWidths.length, needCols - grid.colWidths.length);
  }
  if (needRows > grid.rowHeights.length) {
    grid = insertLines(grid, "row", grid.rowHeights.length, needRows - grid.rowHeights.length);
  }
  const next = { ...grid.cells };
  block.forEach((line, dr) => {
    line.forEach((value, dc) => {
      const c = origin.col + dc;
      const r = origin.row + dr;
      if (c >= MAX_COLUMNS || r >= MAX_ROWS) return;
      if (value === "") delete next[cellKey(c, r)];
      else next[cellKey(c, r)] = value;
    });
  });
  applyGrid(editor, shapeId, withSize({ ...grid, cells: next }), "paste into table");
  return {
    c0: origin.col,
    r0: origin.row,
    c1: Math.min(MAX_COLUMNS - 1, origin.col + blockCols - 1),
    r1: Math.min(MAX_ROWS - 1, origin.row + block.length - 1),
  };
}
