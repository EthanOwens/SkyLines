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
import { suppressReenterEditAfterEndingSession } from "./RichTextTool";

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

export function columnLabel(index: number): string {
  let label = "";
  let n = index;
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
}

export function cellKey(col: number, row: number): string {
  return `${columnLabel(col)}${row + 1}`;
}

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

function parseKey(key: string): Pos | null {
  const m = /^([A-Z]+)(\d+)$/.exec(key);
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) - 1 };
}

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
    const pos = parseKey(key);
    const moved = pos && map(pos);
    if (moved) next[cellKey(moved.col, moved.row)] = value;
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

// Tab-separated rows; values with tabs, quotes or newlines are quoted like Excel does.
function toTsv(cells: Record<string, string>, range: Range): string {
  const lines: string[] = [];
  for (let r = range.r0; r <= range.r1; r++) {
    const line: string[] = [];
    for (let c = range.c0; c <= range.c1; c++) {
      const value = cells[cellKey(c, r)] ?? "";
      line.push(/[\t\n\r"]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
    }
    lines.push(line.join("\t"));
  }
  return lines.join("\n");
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
  const [anchorPos, setAnchor] = useState<Pos>({ col: 0, row: 0 });
  const [focusPos, setFocus] = useState<Pos>({ col: 0, row: 0 });
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [editingCell, setEditingCell] = useState<(Pos & { value: string }) | null>(null);
  // Set while Escape or a commit key is closing the input, so its blur doesn't commit again.
  const closingInputRef = useRef(false);

  const { colWidths, rowHeights, cells } = shape.props;
  const cols = colWidths.length;
  const rows = rowHeights.length;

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

  function select(pos: Pos, extend = false) {
    if (!extend) setAnchor(pos);
    setFocus(pos);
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

  function clearRange(target: Range) {
    const latest = editor.getShape<TableShape>(shape.id);
    if (!latest) return;
    const next = { ...latest.props.cells };
    for (let r = target.r0; r <= target.r1; r++) {
      for (let c = target.c0; c <= target.c1; c++) delete next[cellKey(c, r)];
    }
    if (Object.keys(next).length === Object.keys(latest.props.cells).length) return;
    editor.markHistoryStoppingPoint("clear table cells");
    editor.updateShape<TableShape>({ id: shape.id, type: "table", props: { cells: next } });
  }

  function insertLine(axis: Axis, after: boolean) {
    const latest = editor.getShape<TableShape>(shape.id);
    if (!latest) return;
    const lo = axis === "col" ? range.c0 : range.r0;
    const hi = axis === "col" ? range.c1 : range.r1;
    applyGrid(insertLines(latest.props, axis, after ? hi + 1 : lo, 1), `insert table ${axis}`);
    if (!after) {
      const shift = (p: Pos): Pos => (axis === "col" ? { ...p, col: p.col + 1 } : { ...p, row: p.row + 1 });
      setAnchor(shift(selected));
      setFocus(shift(focused));
    }
  }

  function deleteLine(axis: Axis) {
    const latest = editor.getShape<TableShape>(shape.id);
    if (!latest) return;
    const next = deleteLines(
      latest.props,
      axis,
      axis === "col" ? range.c0 : range.r0,
      axis === "col" ? range.c1 : range.r1,
    );
    if (next) applyGrid(next, `delete table ${axis}`);
  }

  function copyRange(e: React.ClipboardEvent, cut: boolean) {
    if (!isEditing || editingCell) return;
    e.preventDefault();
    e.stopPropagation();
    e.clipboardData.setData("text/plain", toTsv(cells, range));
    if (cut) clearRange(range);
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

  // Stopping the capture-phase event keeps it from tldraw but also from descendants'
  // React handlers, so cell and resize clicks are resolved here from the target.
  function onGridPointerDown(e: React.PointerEvent<HTMLElement>) {
    if (!isEditing) return;
    e.stopPropagation();
    const target = e.target as HTMLElement;
    const handle = target.closest<HTMLElement>("[data-resize]");
    if (handle && e.button === 0) {
      startResize(e, handle);
      return;
    }
    const cell = target.closest<HTMLElement>("[data-cell]");
    if (!cell || target.closest("input")) return;
    const pos = { col: Number(cell.dataset.col), row: Number(cell.dataset.row) };
    const inRange = pos.col >= range.c0 && pos.col <= range.c1 && pos.row >= range.r0 && pos.row <= range.r1;
    if (e.button === 2 && inRange) return;
    select(pos, e.button === 0 && e.shiftKey);
    gridRef.current?.focus();
  }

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
      clearRange(range);
    } else if (e.key.length === 1) {
      startEdit(selected, e.key);
    } else {
      return;
    }
    e.preventDefault();
  }

  const interactive = isEditing ? stopEventPropagation : undefined;
  const menuItems = [
    { label: "Insert row above", run: () => insertLine("row", false), disabled: rows >= MAX_ROWS },
    { label: "Insert row below", run: () => insertLine("row", true), disabled: rows >= MAX_ROWS },
    { label: "Insert column left", run: () => insertLine("col", false), disabled: cols >= MAX_COLUMNS },
    { label: "Insert column right", run: () => insertLine("col", true), disabled: cols >= MAX_COLUMNS },
    { label: "Delete row", run: () => deleteLine("row"), disabled: range.r1 - range.r0 + 1 >= rows },
    { label: "Delete column", run: () => deleteLine("col"), disabled: range.c1 - range.c0 + 1 >= cols },
    { label: "Clear cells", run: () => clearRange(range), disabled: false },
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
          if (!isEditing || !(e.target as HTMLElement).closest("[data-cell]")) return;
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
          pointerEvents: isEditing ? "all" : "none",
          background: "var(--background)",
          color: "var(--foreground)",
          border: isEditing ? "1px solid var(--ring)" : "1px solid var(--border)",
          boxSizing: "border-box",
          outline: "none",
          fontSize: 13,
          overflow: "hidden",
        }}
      >
        {/* Dragging the corner while editing ends the session so tldraw can move the shape. */}
        <div
          style={{ ...gutterStyle, cursor: isEditing ? "grab" : undefined }}
          onPointerDown={(e) => {
            if (isEditing && e.button === 0) {
              editor.setEditingShape(null);
              suppressReenterEditAfterEndingSession();
            }
          }}
        />
        <div style={{ display: "contents" }} onPointerDownCapture={onGridPointerDown} onTouchEndCapture={interactive}>
          {colWidths.map((_, c) => (
            <div key={`h${c}`} style={{ ...gutterStyle, position: "relative" }}>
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
              <div style={{ ...gutterStyle, position: "relative" }}>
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
                const inRange =
                  isEditing && c >= range.c0 && c <= range.c1 && r >= range.r0 && r <= range.r1;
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
                      cells[cellKey(c, r)] ?? ""
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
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
                onClick={() => {
                  setMenu(null);
                  item.run();
                  gridRef.current?.focus();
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
