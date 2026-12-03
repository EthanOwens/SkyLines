"use client";

// A spreadsheet-style tldraw box shape. Cells hold the typed text (a leading "="
// marks a formula) keyed by address such as "A1". The grid is pointer-events:
// none until the shape is being edited, so tldraw selects and drags the whole
// shape; while editing, cells take pointer and key events instead.

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  BaseBoxShapeUtil,
  createShapePropsMigrationSequence,
  HTMLContainer,
  T,
  stopEventPropagation,
  useEditor as useTldrawEditor,
  useIsEditing,
  type RecordProps,
  type TLBaseShape,
} from "@tldraw/tldraw";
import { useAppStore } from "@/stores/appStore";
import { cellKey, columnLabel, createCellDisplay, parseCellKey, rewriteFormulaRefs } from "@/lib/tables/formula";
import { suppressReenterEditAfterEndingSession } from "./RichTextTool";

export { cellKey, columnLabel };

export const TABLE_GUTTER_WIDTH = 36;
export const TABLE_HEADER_HEIGHT = 24;
const DEFAULT_COLUMNS = 4;
const DEFAULT_ROWS = 5;
const DEFAULT_COL_WIDTH = 100;
const DEFAULT_ROW_HEIGHT = 28;

export type TableShapeProps = {
  // Total size including the gutters.
  w: number;
  h: number;
  colWidths: number[];
  rowHeights: number[];
  cells: Record<string, string>;
};

declare module "@tldraw/tlschema" {
  interface TLGlobalShapePropsMap {
    table: TableShapeProps;
  }
}

export type TableShape = TLBaseShape<"table", TableShapeProps>;

export const tableShapeMigrations = createShapePropsMigrationSequence({ sequence: [] });

function sum(values: number[]) {
  return values.reduce((a, b) => a + b, 0);
}

const MIN_COL_WIDTH = 40;
const MIN_ROW_HEIGHT = 20;
const MAX_COLUMNS = 100;
const MAX_ROWS = 500;

type Pos = { col: number; row: number };
type Range = { c0: number; c1: number; r0: number; r1: number };
type Axis = "col" | "row";
type Grid = Pick<TableShapeProps, "colWidths" | "rowHeights" | "cells">;
type GridWithSize = Grid & Pick<TableShapeProps, "w" | "h">;

function withSize(grid: Grid): GridWithSize {
  return {
    ...grid,
    w: TABLE_GUTTER_WIDTH + sum(grid.colWidths),
    h: TABLE_HEADER_HEIGHT + sum(grid.rowHeights),
  };
}

function remapCells(cells: Record<string, string>, map: (pos: Pos) => Pos | null) {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(cells)) {
    const pos = parseCellKey(key);
    const moved = pos && map(pos);
    if (moved) next[cellKey(moved.col, moved.row)] = rewriteFormulaRefs(value, map);
  }
  return next;
}

function insertLines(grid: Grid, axis: Axis, at: number, count: number): GridWithSize {
  const sizes = axis === "col" ? grid.colWidths : grid.rowHeights;
  const fill = Array<number>(count).fill(axis === "col" ? DEFAULT_COL_WIDTH : DEFAULT_ROW_HEIGHT);
  const nextSizes = [...sizes.slice(0, at), ...fill, ...sizes.slice(at)];
  const cells = remapCells(grid.cells, (p) => {
    const i = axis === "col" ? p.col : p.row;
    if (i < at) return p;
    return axis === "col" ? { col: p.col + count, row: p.row } : { col: p.col, row: p.row + count };
  });
  return withSize(
    axis === "col"
      ? { colWidths: nextSizes, rowHeights: grid.rowHeights, cells }
      : { colWidths: grid.colWidths, rowHeights: nextSizes, cells },
  );
}

// Returns null when it would remove every line on the axis.
function deleteLines(grid: Grid, axis: Axis, start: number, end: number): GridWithSize | null {
  const sizes = axis === "col" ? grid.colWidths : grid.rowHeights;
  const count = end - start + 1;
  if (count >= sizes.length) return null;
  const nextSizes = [...sizes.slice(0, start), ...sizes.slice(end + 1)];
  const cells = remapCells(grid.cells, (p) => {
    const i = axis === "col" ? p.col : p.row;
    if (i < start) return p;
    if (i <= end) return null;
    return axis === "col" ? { col: p.col - count, row: p.row } : { col: p.col, row: p.row - count };
  });
  return withSize(
    axis === "col"
      ? { colWidths: nextSizes, rowHeights: grid.rowHeights, cells }
      : { colWidths: grid.colWidths, rowHeights: nextSizes, cells },
  );
}

// Moves lines start..end so the block begins at index `to` among the remaining lines.
function moveLines(grid: Grid, axis: Axis, start: number, end: number, to: number): GridWithSize {
  const sizes = axis === "col" ? grid.colWidths : grid.rowHeights;
  const indices = sizes.map((_, i) => i);
  const remaining = indices.filter((i) => i < start || i > end);
  const block = indices.filter((i) => i >= start && i <= end);
  const order = [...remaining.slice(0, to), ...block, ...remaining.slice(to)];
  const newIndex: number[] = [];
  order.forEach((old, i) => (newIndex[old] = i));
  const nextSizes = order.map((i) => sizes[i]);
  const cells = remapCells(grid.cells, (p) => {
    if (axis === "col") return { col: newIndex[p.col] ?? p.col, row: p.row };
    return { col: p.col, row: newIndex[p.row] ?? p.row };
  });
  return withSize(
    axis === "col"
      ? { colWidths: nextSizes, rowHeights: grid.rowHeights, cells }
      : { colWidths: grid.colWidths, rowHeights: nextSizes, cells },
  );
}

// Tab-separated rows; values with tabs, quotes or newlines are quoted like Excel does.
function toTsv(cells: Record<string, string>, rowIdx: number[], colIdx: number[]): string {
  const lines: string[] = [];
  for (const r of rowIdx) {
    const line: string[] = [];
    for (const c of colIdx) {
      const value = cells[cellKey(c, r)] ?? "";
      line.push(/[\t\n\r"]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
    }
    lines.push(line.join("\t"));
  }
  return lines.join("\n");
}

function span(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

function parseTsv(text: string): string[][] {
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

export class TableShapeUtil extends BaseBoxShapeUtil<TableShape> {
  static override type = "table" as const;

  static override props: RecordProps<TableShape> = {
    w: T.number,
    h: T.number,
    colWidths: T.arrayOf(T.number),
    rowHeights: T.arrayOf(T.number),
    cells: T.dict(T.string, T.string),
  };

  static override migrations = tableShapeMigrations;

  override canEdit() {
    return true;
  }

  // Culled shapes get display:none, which drops them mid-drag in WebView2.
  override canCull() {
    return false;
  }

  override getDefaultProps(): TableShape["props"] {
    const colWidths = Array<number>(DEFAULT_COLUMNS).fill(DEFAULT_COL_WIDTH);
    const rowHeights = Array<number>(DEFAULT_ROWS).fill(DEFAULT_ROW_HEIGHT);
    return {
      w: TABLE_GUTTER_WIDTH + sum(colWidths),
      h: TABLE_HEADER_HEIGHT + sum(rowHeights),
      colWidths,
      rowHeights,
      cells: {},
    };
  }

  component(shape: TableShape) {
    return <TableShapeComponent shape={shape} />;
  }

  indicator(shape: TableShape) {
    return <rect width={shape.props.w} height={shape.props.h} />;
  }
}

const gutterStyle: React.CSSProperties = {
  background: "var(--muted)",
  color: "var(--muted-foreground)",
  fontSize: 11,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  borderRight: "1px solid var(--border)",
  borderBottom: "1px solid var(--border)",
  userSelect: "none",
  boxSizing: "border-box",
};

const resizeHandleStyle: React.CSSProperties = { position: "absolute", zIndex: 1 };

function TableShapeComponent({ shape }: { shape: TableShape }) {
  const editor = useTldrawEditor();
  const isEditing = useIsEditing(shape.id);
  const gridRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // The active cell is the anchor; shift-extension moves the focus end of the range.
  const [anchorPos, setAnchorRaw] = useState<Pos>({ col: 0, row: 0 });
  const [focusPos, setFocus] = useState<Pos>({ col: 0, row: 0 });
  // Ctrl-toggled whole columns or rows besides the anchor/focus range.
  const [multi, setMulti] = useState<{ axis: Axis; ranges: Range[] } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const menuPressedRef = useRef(false);
  const [moveDrop, setMoveDrop] = useState<{ axis: Axis; px: number } | null>(null);
  const [editingCell, setEditingCell] = useState<(Pos & { value: string }) | null>(null);
  // Set while Escape or a commit key is closing the input, so its blur doesn't commit again.
  const closingInputRef = useRef(false);

  const { colWidths, rowHeights, cells } = shape.props;
  const cols = colWidths.length;
  const rows = rowHeights.length;
  const displayCell = createCellDisplay(cells, cols, rows);

  function clamp(pos: Pos): Pos {
    return {
      col: Math.max(0, Math.min(cols - 1, pos.col)),
      row: Math.max(0, Math.min(rows - 1, pos.row)),
    };
  }
  // Structural edits can shrink the grid under a stale selection.
  const selected = clamp(anchorPos);
  const focused = clamp(focusPos);
  const range: Range = {
    c0: Math.min(selected.col, focused.col),
    c1: Math.max(selected.col, focused.col),
    r0: Math.min(selected.row, focused.row),
    r1: Math.max(selected.row, focused.row),
  };

  function setAnchor(pos: Pos) {
    setAnchorRaw(pos);
    setMulti(null);
  }

  function select(pos: Pos, extend = false) {
    if (!extend) setAnchorRaw(pos);
    setMulti(null);
    setFocus(pos);
  }

  const allRanges: Range[] = multi ? [...multi.ranges, range] : [range];
  const inSelection = (pos: Pos) =>
    allRanges.some((r) => pos.col >= r.c0 && pos.col <= r.c1 && pos.row >= r.r0 && pos.row <= r.r1);
  const isLineRange = (axis: Axis, r: Range) =>
    axis === "col" ? r.r0 === 0 && r.r1 === rows - 1 : r.c0 === 0 && r.c1 === cols - 1;
  const lineSelected = (axis: Axis, index: number) =>
    allRanges.some(
      (r) =>
        isLineRange(axis, r) && (axis === "col" ? index >= r.c0 && index <= r.c1 : index >= r.r0 && index <= r.r1),
    );
  const selectedIndices = (axis: Axis) =>
    [...new Set(allRanges.flatMap((r) => (axis === "col" ? span(r.c0, r.c1) : span(r.r0, r.r1))))].sort(
      (a, b) => a - b,
    );

  function toggleLine(axis: Axis, index: number) {
    const lo = (r: Range) => (axis === "col" ? r.c0 : r.r0);
    const hi = (r: Range) => (axis === "col" ? r.c1 : r.r1);
    const part = (r: Range, a: number, b: number): Range =>
      axis === "col" ? { ...r, c0: a, c1: b } : { ...r, r0: a, r1: b };
    const base = multi?.axis === axis ? allRanges : [range];
    const ranges = base.filter((r) => isLineRange(axis, r));
    const hit = ranges.findIndex((r) => index >= lo(r) && index <= hi(r));
    let next: Range[];
    if (hit >= 0) {
      const r = ranges[hit];
      next = ranges.filter((_, i) => i !== hit);
      if (lo(r) < index) next.push(part(r, lo(r), index - 1));
      if (hi(r) > index) next.push(part(r, index + 1, hi(r)));
    } else {
      next = [
        ...ranges,
        axis === "col"
          ? { c0: index, c1: index, r0: 0, r1: rows - 1 }
          : { c0: 0, c1: cols - 1, r0: index, r1: index },
      ];
    }
    if (next.length === 0) {
      const cell = axis === "col" ? { col: index, row: 0 } : { col: 0, row: index };
      setAnchorRaw(cell);
      setFocus(cell);
      setMulti(null);
      return;
    }
    const main = next[next.length - 1];
    setAnchorRaw({ col: main.c0, row: main.r0 });
    setFocus({ col: main.c1, row: main.r1 });
    setMulti(next.length > 1 ? { axis, ranges: next.slice(0, -1) } : null);
  }

  const hasInput = editingCell !== null;
  useEffect(() => {
    if (!isEditing) {
      setEditingCell(null);
      setMenu(null);
      return;
    }
    // A text box that was being edited can leave a destroyed Tiptap editor in the store.
    const { activeEditor, setActiveEditor } = useAppStore.getState();
    if (activeEditor?.isDestroyed) setActiveEditor(null);
    if (hasInput) return;
    // The Insert button or tldraw's container may take focus after the shape starts
    // editing, so focus again on the next frame.
    gridRef.current?.focus();
    const frame = requestAnimationFrame(() => {
      if (!inputRef.current) gridRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isEditing, hasInput]);

  useEffect(() => {
    if (!editingCell) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    // Only when an edit starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingCell?.col, editingCell?.row]);

  function startEdit(pos: Pos, initial?: string) {
    closingInputRef.current = false;
    select(pos);
    setEditingCell({ ...pos, value: initial ?? cells[cellKey(pos.col, pos.row)] ?? "" });
  }

  function commit(edit: Pos & { value: string }) {
    const latest = editor.getShape<TableShape>(shape.id);
    if (!latest) return;
    const key = cellKey(edit.col, edit.row);
    const previous = latest.props.cells[key] ?? "";
    if (previous === edit.value) return;
    const next = { ...latest.props.cells };
    if (edit.value === "") delete next[key];
    else next[key] = edit.value;
    editor.markHistoryStoppingPoint("edit table cell");
    editor.updateShape<TableShape>({ id: shape.id, type: "table", props: { cells: next } });
  }

  function finishEdit(move: Pos | null, save: boolean) {
    if (!editingCell || closingInputRef.current) return;
    closingInputRef.current = true;
    if (save) commit(editingCell);
    setEditingCell(null);
    if (move) select(move);
    gridRef.current?.focus();
  }

  function applyGrid(next: GridWithSize, label: string) {
    editor.markHistoryStoppingPoint(label);
    editor.updateShape<TableShape>({ id: shape.id, type: "table", props: next });
  }

  function clearRanges(targets: Range[]) {
    const latest = editor.getShape<TableShape>(shape.id);
    if (!latest) return;
    const next = { ...latest.props.cells };
    for (const target of targets) {
      for (let r = target.r0; r <= target.r1; r++) {
        for (let c = target.c0; c <= target.c1; c++) delete next[cellKey(c, r)];
      }
    }
    if (Object.keys(next).length === Object.keys(latest.props.cells).length) return;
    editor.markHistoryStoppingPoint("clear table cells");
    editor.updateShape<TableShape>({ id: shape.id, type: "table", props: { cells: next } });
  }

  function insertLine(axis: Axis, after: boolean, atEnd = false) {
    const latest = editor.getShape<TableShape>(shape.id);
    if (!latest) return;
    const lo = axis === "col" ? range.c0 : range.r0;
    const hi = axis === "col" ? range.c1 : range.r1;
    const size = axis === "col" ? latest.props.colWidths.length : latest.props.rowHeights.length;
    applyGrid(insertLines(latest.props, axis, atEnd ? size : after ? hi + 1 : lo, 1), `insert table ${axis}`);
    if (!after && !atEnd) {
      const shift = (p: Pos): Pos => (axis === "col" ? { ...p, col: p.col + 1 } : { ...p, row: p.row + 1 });
      setAnchorRaw(shift(selected));
      setFocus(shift(focused));
    }
  }

  function deleteLine(axis: Axis) {
    const latest = editor.getShape<TableShape>(shape.id);
    if (!latest) return;
    const indices = selectedIndices(axis);
    if (indices.length >= (axis === "col" ? cols : rows)) return;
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
      if (!next) return;
      grid = next;
    }
    applyGrid(withSize(grid), `delete table ${axis}`);
    setMulti(null);
  }

  function copyRange(e: React.ClipboardEvent, cut: boolean) {
    if (!isEditing || editingCell) return;
    e.preventDefault();
    e.stopPropagation();
    const axis = multi?.axis;
    const tsv = axis
      ? toTsv(
          cells,
          axis === "row" ? selectedIndices("row") : span(0, rows - 1),
          axis === "col" ? selectedIndices("col") : span(0, cols - 1),
        )
      : toTsv(cells, span(range.r0, range.r1), span(range.c0, range.c1));
    e.clipboardData.setData("text/plain", tsv);
    if (cut) clearRanges(allRanges);
  }

  function pasteBlock(e: React.ClipboardEvent<HTMLDivElement>) {
    if (!isEditing || editingCell) return;
    e.stopPropagation();
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const latest = editor.getShape<TableShape>(shape.id);
    if (!latest) return;
    // Tests dispatch the event on a cell; a real paste targets the focused grid, so use the selection.
    const targetCell = (e.target as HTMLElement).closest<HTMLElement>("[data-cell]");
    const origin = targetCell
      ? { col: Number(targetCell.dataset.col), row: Number(targetCell.dataset.row) }
      : selected;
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
    applyGrid(withSize({ ...grid, cells: next }), "paste into table");
    setAnchor(origin);
    setFocus({
      col: Math.min(MAX_COLUMNS - 1, origin.col + blockCols - 1),
      row: Math.min(MAX_ROWS - 1, origin.row + block.length - 1),
    });
  }

  function startResize(e: React.PointerEvent, handle: HTMLElement) {
    const axis = handle.dataset.resize as Axis;
    const index = Number(handle.dataset.index);
    const latest = editor.getShape<TableShape>(shape.id);
    if (!latest) return;
    const startSize = (axis === "col" ? latest.props.colWidths : latest.props.rowHeights)[index];
    const startPoint = axis === "col" ? e.clientX : e.clientY;
    const zoom = editor.getZoomLevel();
    const min = axis === "col" ? MIN_COL_WIDTH : MIN_ROW_HEIGHT;
    editor.markHistoryStoppingPoint(`resize table ${axis}`);
    handle.setPointerCapture(e.pointerId);
    const onMove = (ev: PointerEvent) => {
      ev.stopPropagation();
      const current = editor.getShape<TableShape>(shape.id);
      if (!current) return;
      const point = axis === "col" ? ev.clientX : ev.clientY;
      const size = Math.max(min, Math.round(startSize + (point - startPoint) / zoom));
      const sizes = [...(axis === "col" ? current.props.colWidths : current.props.rowHeights)];
      sizes[index] = size;
      const next = withSize({
        ...current.props,
        ...(axis === "col" ? { colWidths: sizes } : { rowHeights: sizes }),
      });
      editor.updateShape<TableShape>({
        id: shape.id,
        type: "table",
        props: { w: next.w, h: next.h, colWidths: next.colWidths, rowHeights: next.rowHeights },
      });
    };
    const onEnd = (ev: PointerEvent) => {
      ev.stopPropagation();
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  }

  function startMove(e: React.PointerEvent, handle: HTMLElement, axis: Axis) {
    const latest = editor.getShape<TableShape>(shape.id);
    if (!latest) return;
    const sizes = axis === "col" ? latest.props.colWidths : latest.props.rowHeights;
    const start = axis === "col" ? range.c0 : range.r0;
    const end = axis === "col" ? range.c1 : range.r1;
    const starts: number[] = [];
    sizes.reduce((acc, size, i) => ((starts[i] = acc), acc + size), 0);
    const blockCenter = starts[start] + sum(sizes.slice(start, end + 1)) / 2;
    const remaining = sizes.map((_, i) => i).filter((i) => i < start || i > end);
    const startPoint = axis === "col" ? e.clientX : e.clientY;
    const zoom = editor.getZoomLevel();
    let dragged = false;
    const pointOf = (ev: PointerEvent) => (axis === "col" ? ev.clientX : ev.clientY);
    const target = (ev: PointerEvent) => {
      const center = blockCenter + (pointOf(ev) - startPoint) / zoom;
      return remaining.filter((i) => starts[i] + sizes[i] / 2 < center).length;
    };
    handle.setPointerCapture(e.pointerId);
    const onMove = (ev: PointerEvent) => {
      ev.stopPropagation();
      if (!dragged && Math.abs(pointOf(ev) - startPoint) < 4) return;
      dragged = true;
      const to = target(ev);
      if (to === start) {
        setMoveDrop(null);
        return;
      }
      const before = remaining[to - 1];
      setMoveDrop({ axis, px: before === undefined ? 0 : starts[before] + sizes[before] });
    };
    const onEnd = (ev: PointerEvent) => {
      ev.stopPropagation();
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
      setMoveDrop(null);
      if (!dragged || ev.type === "pointercancel") return;
      const to = target(ev);
      if (to === start) return;
      const current = editor.getShape<TableShape>(shape.id);
      if (!current) return;
      applyGrid(moveLines(current.props, axis, start, end, to), `move table ${axis}`);
      const last = to + (end - start);
      if (axis === "col") {
        setAnchor({ col: to, row: 0 });
        setFocus({ col: last, row: rows - 1 });
      } else {
        setAnchor({ col: 0, row: to });
        setFocus({ col: cols - 1, row: last });
      }
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  }

  // Stopping the capture-phase event keeps it from tldraw but also from descendants'
  // React handlers, so cell, header and resize clicks are resolved here from the target.
  function onGridPointerDown(e: React.PointerEvent<HTMLElement>) {
    const target = e.target as HTMLElement;
    const handle = target.closest<HTMLElement>("[data-resize]");
    const header = target.closest<HTMLElement>("[data-header]");
    const cell = target.closest<HTMLElement>("[data-cell]");
    if (!isEditing) {
      // A single press starts editing, except while a drawing tool is active.
      const tool = editor.getCurrentToolId();
      if (e.button !== 0 || (tool !== "select" && tool !== "rich-text") || !(header || cell)) return;
      e.stopPropagation();
      editor.select(shape.id);
      editor.setEditingShape(shape.id);
    } else {
      e.stopPropagation();
      if (handle && e.button === 0) {
        startResize(e, handle);
        return;
      }
    }
    if (header) {
      const kind = header.dataset.header;
      const index = Number(header.dataset.index);
      if (e.button === 2) {
        // Right-clicking a header selects that line unless it is already inside the selection.
        if (kind === "col" && !lineSelected("col", index)) {
          setAnchor({ col: index, row: 0 });
          setFocus({ col: index, row: rows - 1 });
        } else if (kind === "row" && !lineSelected("row", index)) {
          setAnchor({ col: 0, row: index });
          setFocus({ col: cols - 1, row: index });
        }
        return;
      }
      if (e.button !== 0) return;
      const toggleModifier = /Mac/i.test(navigator.platform) ? e.metaKey : e.ctrlKey;
      if (toggleModifier && (kind === "col" || kind === "row")) {
        toggleLine(kind, index);
        gridRef.current?.focus();
        return;
      }
      if (kind === "all") {
        setAnchor({ col: 0, row: 0 });
        setFocus({ col: cols - 1, row: rows - 1 });
      } else if (kind === "col") {
        const wasSelected =
          isEditing && !multi && range.r0 === 0 && range.r1 === rows - 1 && index >= range.c0 && index <= range.c1;
        if (wasSelected && !e.shiftKey) {
          startMove(e, header, "col");
          return;
        }
        setAnchor({ col: e.shiftKey ? selected.col : index, row: 0 });
        setFocus({ col: index, row: rows - 1 });
      } else {
        const wasSelected =
          isEditing && !multi && range.c0 === 0 && range.c1 === cols - 1 && index >= range.r0 && index <= range.r1;
        if (wasSelected && !e.shiftKey) {
          startMove(e, header, "row");
          return;
        }
        setAnchor({ col: 0, row: e.shiftKey ? selected.row : index });
        setFocus({ col: cols - 1, row: index });
      }
      gridRef.current?.focus();
      return;
    }
    if (!cell || target.closest("input")) return;
    const pos = { col: Number(cell.dataset.col), row: Number(cell.dataset.row) };
    if (e.button === 2 && inSelection(pos)) return;
    select(pos, e.button === 0 && e.shiftKey);
    gridRef.current?.focus();
    if (e.button === 0) startDragSelect(pos);
  }

  function startDragSelect(origin: Pos) {
    dragCleanupRef.current?.();
    let last = cellKey(origin.col, origin.row);
    const onMove = (ev: PointerEvent) => {
      const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-cell]");
      if (!hit || !gridRef.current?.contains(hit)) return;
      const key = hit.dataset.cell!;
      if (key === last) return;
      last = key;
      setFocus({ col: Number(hit.dataset.col), row: Number(hit.dataset.row) });
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", stop, true);
      window.removeEventListener("pointercancel", stop, true);
      window.removeEventListener("blur", stop);
      dragCleanupRef.current = null;
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", stop, true);
    window.addEventListener("pointercancel", stop, true);
    window.addEventListener("blur", stop);
    dragCleanupRef.current = stop;
  }

  useEffect(() => () => dragCleanupRef.current?.(), []);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return;
      setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [menu]);

  function onInputKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (!editingCell) return;
    if (e.key === "Enter") {
      e.preventDefault();
      finishEdit(clamp({ col: editingCell.col, row: editingCell.row + 1 }), true);
    } else if (e.key === "Tab") {
      e.preventDefault();
      const dx = e.shiftKey ? -1 : 1;
      finishEdit(clamp({ col: editingCell.col + dx, row: editingCell.row }), true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      finishEdit(null, false);
    }
  }

  function onGridKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (!isEditing || editingCell) return;
    // Let undo, redo and other shortcuts through; Escape ends the shape's edit session.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      setAnchor({ col: 0, row: 0 });
      setFocus({ col: cols - 1, row: rows - 1 });
      e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.key === "Escape") return;
    const moves: Record<string, Pos> = {
      ArrowUp: { col: 0, row: -1 },
      ArrowDown: { col: 0, row: 1 },
      ArrowLeft: { col: -1, row: 0 },
      ArrowRight: { col: 1, row: 0 },
    };
    const move = moves[e.key];
    if (move) {
      const from = e.shiftKey ? focused : selected;
      select(clamp({ col: from.col + move.col, row: from.row + move.row }), e.shiftKey);
    } else if (e.key === "Enter" || e.key === "F2") {
      startEdit(selected);
    } else if (e.key === "Tab") {
      select(clamp({ col: selected.col + (e.shiftKey ? -1 : 1), row: selected.row }));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      clearRanges(allRanges);
    } else if (e.key.length === 1) {
      startEdit(selected, e.key);
    } else {
      return;
    }
    e.preventDefault();
  }

  function runMenuItem(run: () => void) {
    setMenu(null);
    run();
    gridRef.current?.focus();
  }

  const interactive = isEditing ? stopEventPropagation : undefined;
  const menuItems = [
    { label: "Insert row above", run: () => insertLine("row", false), disabled: rows >= MAX_ROWS },
    { label: "Insert row below", run: () => insertLine("row", true), disabled: rows >= MAX_ROWS },
    { label: "Insert column left", run: () => insertLine("col", false), disabled: cols >= MAX_COLUMNS },
    { label: "Insert column right", run: () => insertLine("col", true), disabled: cols >= MAX_COLUMNS },
    { label: "Delete row", run: () => deleteLine("row"), disabled: selectedIndices("row").length >= rows },
    { label: "Delete column", run: () => deleteLine("col"), disabled: selectedIndices("col").length >= cols },
    { label: "Clear cells", run: () => clearRanges(allRanges), disabled: false },
  ];

  return (
    <HTMLContainer id={shape.id}>
      <div
        ref={gridRef}
        tabIndex={-1}
        onKeyDown={(e) => {
          onGridKeyDown(e);
          const isSelectAll = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a";
          const passesToTldraw = !editingCell && !isSelectAll && (e.ctrlKey || e.metaKey || e.key === "Escape");
          if (isEditing && !passesToTldraw) e.stopPropagation();
        }}
        onKeyUp={isEditing ? (e) => e.stopPropagation() : undefined}
        onCopy={(e) => copyRange(e, false)}
        onCut={(e) => copyRange(e, true)}
        onPaste={pasteBlock}
        onContextMenu={(e) => {
          if (!isEditing || !(e.target as HTMLElement).closest("[data-cell], [data-header]")) return;
          e.preventDefault();
          e.stopPropagation();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
        style={{
          width: shape.props.w,
          height: shape.props.h,
          display: "grid",
          gridTemplateColumns: `${TABLE_GUTTER_WIDTH}px ${colWidths.map((w) => `${w}px`).join(" ")}`,
          gridTemplateRows: `${TABLE_HEADER_HEIGHT}px ${rowHeights.map((h) => `${h}px`).join(" ")}`,
          pointerEvents: "all",
          position: "relative",
          background: "var(--background)",
          color: "var(--foreground)",
          border: isEditing ? "1px solid var(--ring)" : "1px solid var(--border)",
          boxSizing: "border-box",
          outline: "none",
          fontSize: 13,
          overflow: "hidden",
          userSelect: "none",
        }}
      >
        {/* Outside the capture wrapper, so tldraw sees the press and drags the shape. */}
        <div
          title="Drag to move table"
          onPointerDown={(e) => {
            if (isEditing && e.button === 0) {
              editor.setEditingShape(null);
              suppressReenterEditAfterEndingSession();
            }
          }}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 7,
            zIndex: 2,
            cursor: "grab",
            background: isEditing ? "var(--ring)" : "color-mix(in srgb, var(--muted-foreground) 25%, transparent)",
            opacity: isEditing ? 0.6 : 1,
          }}
        />
        <div data-header="all" style={gutterStyle} />
        <div style={{ display: "contents" }} onPointerDownCapture={onGridPointerDown} onTouchEndCapture={interactive}>
          {colWidths.map((_, c) => (
            <div
              key={`h${c}`}
              data-header="col"
              data-index={c}
              style={{ ...gutterStyle, position: "relative" }}
            >
              {columnLabel(c)}
              {isEditing && (
                <div
                  data-resize="col"
                  data-index={c}
                  style={{ ...resizeHandleStyle, right: -3, top: 0, width: 6, height: "100%", cursor: "col-resize" }}
                />
              )}
            </div>
          ))}
          {rowHeights.map((_, r) => (
            <div key={`r${r}`} style={{ display: "contents" }}>
              <div data-header="row" data-index={r} style={{ ...gutterStyle, position: "relative" }}>
                {r + 1}
                {isEditing && (
                  <div
                    data-resize="row"
                    data-index={r}
                    style={{ ...resizeHandleStyle, bottom: -3, left: 0, height: 6, width: "100%", cursor: "row-resize" }}
                  />
                )}
              </div>
              {colWidths.map((_, c) => {
                const isSelected = isEditing && selected.col === c && selected.row === r;
                const inRange = isEditing && inSelection({ col: c, row: r });
                const isInput = editingCell?.col === c && editingCell.row === r;
                return (
                  <div
                    key={c}
                    data-cell={cellKey(c, r)}
                    data-col={c}
                    data-row={r}
                    onDoubleClick={() => startEdit({ col: c, row: r })}
                    style={{
                      position: "relative",
                      borderRight: "1px solid var(--border)",
                      borderBottom: "1px solid var(--border)",
                      boxSizing: "border-box",
                      padding: "0 6px",
                      display: "flex",
                      alignItems: "center",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      background:
                        inRange && !isSelected ? "color-mix(in srgb, var(--ring) 18%, transparent)" : undefined,
                      outline: isSelected ? "2px solid var(--ring)" : undefined,
                      outlineOffset: -2,
                    }}
                  >
                    {isInput ? (
                      <input
                        ref={inputRef}
                        value={editingCell.value}
                        onChange={(e) => setEditingCell({ ...editingCell, value: e.target.value })}
                        onKeyDown={onInputKeyDown}
                        onBlur={() => finishEdit(null, true)}
                        style={{
                          position: "absolute",
                          inset: 0,
                          width: "100%",
                          height: "100%",
                          padding: "0 6px",
                          border: "none",
                          outline: "none",
                          background: "var(--background)",
                          color: "inherit",
                          font: "inherit",
                        }}
                      />
                    ) : (
                      displayCell(cellKey(c, r))
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {moveDrop && (
          <div
            style={{
              position: "absolute",
              background: "var(--ring)",
              zIndex: 3,
              pointerEvents: "none",
              ...(moveDrop.axis === "col"
                ? { left: TABLE_GUTTER_WIDTH + moveDrop.px - 1, top: 0, width: 2, height: "100%" }
                : { top: TABLE_HEADER_HEIGHT + moveDrop.px - 1, left: 0, height: 2, width: "100%" }),
            }}
          />
        )}
      </div>
      {(
        [
          { axis: "col", disabled: cols >= MAX_COLUMNS, label: "Add column", style: { left: shape.props.w + 2, top: TABLE_HEADER_HEIGHT, width: 18, height: 24 } },
          { axis: "row", disabled: rows >= MAX_ROWS, label: "Add row", style: { top: shape.props.h + 2, left: TABLE_GUTTER_WIDTH, height: 18, width: 24 } },
        ] as const
      ).map((b) => (
        <button
          key={b.axis}
          type="button"
          title={b.label}
          aria-label={b.label}
          disabled={b.disabled}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            if (e.button !== 0 || b.disabled) return;
            insertLine(b.axis, true, true);
          }}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="opacity-30 hover:opacity-100"
          style={{
            position: "absolute",
            pointerEvents: "all",
            zIndex: 4,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 0,
            fontSize: 14,
            lineHeight: 1,
            borderRadius: 4,
            border: "1px solid var(--border)",
            background: "var(--background)",
            color: "var(--foreground)",
            cursor: b.disabled ? "default" : "pointer",
            ...b.style,
          }}
        >
          +
        </button>
      ))}
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            onContextMenu={(e) => e.preventDefault()}
            style={{
              position: "fixed",
              left: menu.x,
              top: menu.y,
              zIndex: 10000,
              minWidth: 170,
              padding: 4,
              background: "var(--popover, var(--background))",
              color: "var(--popover-foreground, var(--foreground))",
              border: "1px solid var(--border)",
              borderRadius: 6,
              boxShadow: "0 4px 16px rgba(0,0,0,0.25)",
              fontSize: 13,
            }}
          >
            {menuItems.map((item) => (
              <button
                key={item.label}
                role="menuitem"
                disabled={item.disabled}
                // Act on pointerdown: moving focus to the button can end the shape's edit session
                // before a real click fires. onClick covers keyboard activation.
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  if (e.button !== 0 || item.disabled) return;
                  menuPressedRef.current = true;
                  runMenuItem(item.run);
                }}
                onClick={() => {
                  if (menuPressedRef.current) {
                    menuPressedRef.current = false;
                    return;
                  }
                  if (!item.disabled) runMenuItem(item.run);
                }}
                className="hover:bg-accent"
                style={{
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  padding: "4px 8px",
                  borderRadius: 4,
                  opacity: item.disabled ? 0.4 : 1,
                  cursor: item.disabled ? "default" : "pointer",
                }}
              >
                {item.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </HTMLContainer>
  );
}
