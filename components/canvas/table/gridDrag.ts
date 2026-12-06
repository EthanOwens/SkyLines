import type { Editor, TLShapeId } from "@tldraw/tldraw";
import type { TableShape } from "../TableShape";
import { applyGrid, fillSelection, gridOf } from "@/lib/tables/actions";
import { cellDisplay, resolveCellType } from "@/lib/tables/cellType";
import { fillTarget, planFill, type FillPlan } from "@/lib/tables/fill";
import { cellKey, columnLabel } from "@/lib/tables/formula";
import {
  DEFAULT_COL_WIDTH,
  DEFAULT_ROW_HEIGHT,
  MAX_COL_WIDTH,
  MAX_COLUMNS,
  MAX_ROWS,
  MIN_COL_WIDTH,
  MIN_ROW_HEIGHT,
  TABLE_GUTTER_WIDTH,
  TABLE_HEADER_HEIGHT,
  getCellDisplay,
  moveLines,
  moveOrder,
  sum,
  withSize,
  type Axis,
  type Pos,
  type Range,
} from "@/lib/tables/grid";
import { mergeAt } from "@/lib/tables/merges";
import { tableStyleFor } from "@/lib/tables/styles";

export type MoveDrop = { axis: Axis; px: number };

export function startResize(
  editor: Editor,
  shapeId: TLShapeId,
  e: React.PointerEvent,
  handle: HTMLElement,
) {
  const axis = handle.dataset.resize as Axis;
  const index = Number(handle.dataset.index);
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const startSize = (axis === "col" ? latest.props.colWidths : latest.props.rowHeights)[index];
  const startPoint = axis === "col" ? e.clientX : e.clientY;
  const zoom = editor.getZoomLevel();
  const min = axis === "col" ? MIN_COL_WIDTH : MIN_ROW_HEIGHT;
  editor.markHistoryStoppingPoint(`resize table ${axis}`);
  handle.setPointerCapture(e.pointerId);
  const onMove = (ev: PointerEvent) => {
    ev.stopPropagation();
    const current = editor.getShape<TableShape>(shapeId);
    if (!current) return;
    const point = axis === "col" ? ev.clientX : ev.clientY;
    const size = Math.max(min, Math.round(startSize + (point - startPoint) / zoom));
    const sizes = [...(axis === "col" ? current.props.colWidths : current.props.rowHeights)];
    sizes[index] = size;
    const next = withSize({
      ...gridOf(current.props),
      ...(axis === "col" ? { colWidths: sizes } : { rowHeights: sizes }),
    });
    editor.updateShape<TableShape>({
      id: shapeId,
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

export type StartMoveArgs = {
  editor: Editor;
  shapeId: TLShapeId;
  e: React.PointerEvent;
  handle: HTMLElement;
  axis: Axis;
  // The selected block of lines being dragged.
  start: number;
  end: number;
  setMoveDrop: (drop: MoveDrop | null) => void;
  // Called after the move with the block's new first and last index.
  onMoved: (to: number, last: number) => void;
};

export function startMove({ editor, shapeId, e, handle, axis, start, end, setMoveDrop, onMoved }: StartMoveArgs) {
  const latest = editor.getShape<TableShape>(shapeId);
  if (!latest) return;
  const { hiddenCols, hiddenRows, filteredRows } = latest.props.settings;
  const hidden = axis === "col" ? (hiddenCols ?? []) : [...(hiddenRows ?? []), ...(filteredRows ?? [])];
  // Hidden lines take no space on screen.
  const sizes = (axis === "col" ? latest.props.colWidths : latest.props.rowHeights).map((size, i) =>
    hidden.includes(i) ? 0 : size,
  );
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
    const current = editor.getShape<TableShape>(shapeId);
    if (!current) return;
    const count = axis === "col" ? current.props.colWidths.length : current.props.rowHeights.length;
    applyGrid(editor, shapeId, moveLines(gridOf(current.props), axis, start, end, to), `move table ${axis}`, [
      { kind: "permute", axis, order: moveOrder(count, start, end, to) },
    ]);
    onMoved(to, to + (end - start));
  };
  handle.addEventListener("pointermove", onMove);
  handle.addEventListener("pointerup", onEnd);
  handle.addEventListener("pointercancel", onEnd);
}

// Returns a function that stops the drag.
export function startDragSelect(origin: Pos, grid: HTMLElement, setFocus: (pos: Pos) => void, onStop: () => void) {
  let last = cellKey(origin.col, origin.row);
  const onMove = (ev: PointerEvent) => {
    const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-cell]");
    if (!hit || !grid.contains(hit)) return;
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
    onStop();
  };
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", stop, true);
  window.addEventListener("pointercancel", stop, true);
  window.addEventListener("blur", stop);
  return stop;
}

// Where the cells in the line span sit along their axis, in table pixels; lines past the grid take `fallback`.
function linePx(sizes: number[], hidden: ReadonlySet<number>, from: number, to: number, fallback: number) {
  let start = 0;
  let size = 0;
  for (let i = 0; i <= to; i++) {
    const s = i < sizes.length ? (hidden.has(i) ? 0 : sizes[i]) : fallback;
    if (i < from) start += s;
    else size += s;
  }
  return { start, size };
}

// The line holding `offset`; past the last line it counts default-sized lines the grid would grow by.
function lineAt(sizes: number[], hidden: ReadonlySet<number>, offset: number, fallback: number) {
  let acc = 0;
  for (let i = 0; i < sizes.length; i++) {
    if (hidden.has(i)) continue;
    if (offset < acc + sizes[i]) return i;
    acc += sizes[i];
  }
  return sizes.length + Math.floor((offset - acc) / fallback);
}

export type FillPreview = { left: number; top: number; width: number; height: number };

type StartFillArgs = {
  editor: Editor;
  shapeId: TLShapeId;
  grid: HTMLElement;
  source: Range;
  setPreview: (preview: FillPreview | null) => void;
  // Called with the source plus the filled cells.
  onFilled: (range: Range) => void;
};

// Drags the fill handle: tracks the pointer on the window and fills on release (Ctrl or Cmd copies
// without a series). Returns a function that cancels the drag.
export function startFill({ editor, shapeId, grid, source, setPreview, onFilled }: StartFillArgs) {
  const planAt = (ev: PointerEvent): FillPlan | null => {
    const shape = editor.getShape<TableShape>(shapeId);
    if (!shape) return null;
    const { colWidths, rowHeights, settings } = shape.props;
    const rect = grid.getBoundingClientRect();
    const scale = rect.width / grid.offsetWidth || 1;
    const x = (ev.clientX - rect.left) / scale - grid.clientLeft - TABLE_GUTTER_WIDTH;
    const y = (ev.clientY - rect.top) / scale - grid.clientTop - TABLE_HEADER_HEIGHT;
    const hiddenRows = new Set([...(settings.hiddenRows ?? []), ...(settings.filteredRows ?? [])]);
    const hiddenCols = new Set(settings.hiddenCols ?? []);
    return planFill(source, {
      col: lineAt(colWidths, hiddenCols, x, DEFAULT_COL_WIDTH),
      row: lineAt(rowHeights, hiddenRows, y, DEFAULT_ROW_HEIGHT),
    });
  };
  const preview = (plan: FillPlan | null) => {
    const shape = editor.getShape<TableShape>(shapeId);
    if (!plan || !shape) return setPreview(null);
    const { colWidths, rowHeights, settings } = shape.props;
    const hiddenRows = new Set([...(settings.hiddenRows ?? []), ...(settings.filteredRows ?? [])]);
    const hiddenCols = new Set(settings.hiddenCols ?? []);
    const t = fillTarget(source, plan, (plan.axis === "col" ? MAX_COLUMNS : MAX_ROWS) - 1);
    const cols = linePx(colWidths, hiddenCols, t.c0, t.c1, DEFAULT_COL_WIDTH);
    const rows = linePx(rowHeights, hiddenRows, t.r0, t.r1, DEFAULT_ROW_HEIGHT);
    setPreview({ left: TABLE_GUTTER_WIDTH + cols.start, top: TABLE_HEADER_HEIGHT + rows.start, width: cols.size, height: rows.size });
  };
  const onMove = (ev: PointerEvent) => preview(planAt(ev));
  const stop = () => {
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", cancel, true);
    window.removeEventListener("blur", cancel);
    setPreview(null);
  };
  const cancel = () => stop();
  const onUp = (ev: PointerEvent) => {
    stop();
    const plan = planAt(ev);
    if (!plan) return;
    const filled = fillSelection(editor, shapeId, source, plan, ev.ctrlKey || ev.metaKey);
    if (filled) onFilled(filled);
  };
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", cancel, true);
  window.addEventListener("blur", cancel);
  return stop;
}

// Sizes each column to its widest displayed text (the header label included), as one undo step.
// Hidden columns, merged cells, wrapped text and checkboxes don't count.
export function autoFitColumns(editor: Editor, shapeId: TLShapeId, columns: number[], grid: HTMLElement) {
  const latest = editor.getShape<TableShape>(shapeId);
  const ctx = document.createElement("canvas").getContext("2d");
  if (!latest || !ctx) return;
  const { cells, styles, colWidths, rowHeights, settings } = latest.props;
  const display = getCellDisplay(cells, colWidths.length, rowHeights.length, settings.tableId);
  const hiddenRows = new Set([...(settings.hiddenRows ?? []), ...(settings.filteredRows ?? [])]);
  const hiddenCols = new Set(settings.hiddenCols ?? []);
  const merges = settings.merges ?? [];
  const family = getComputedStyle(grid).fontFamily;
  const measure = (text: string, size: number, bold: boolean, italic: boolean) => {
    ctx.font = `${italic ? "italic " : ""}${bold ? "700 " : ""}${size}px ${family}`;
    return ctx.measureText(text).width;
  };
  const next = [...colWidths];
  for (const c of columns) {
    if (hiddenCols.has(c) || c >= colWidths.length) continue;
    let width = measure(columnLabel(c), 11, false, false) + 12;
    for (let r = 0; r < rowHeights.length; r++) {
      if (hiddenRows.has(r) || mergeAt(merges, c, r)) continue;
      const key = cellKey(c, r);
      const style = styles[key];
      const type = resolveCellType(style, settings.columnTypes, settings.headerRow, c, r);
      if (type === "checkbox" || style?.wrap) continue;
      const text = cellDisplay(cells[key] ?? "", display(key), style, type);
      if (!text) continue;
      const bold = !!(style?.bold || tableStyleFor(settings, r).bold);
      // The cell's 6px side padding grows to 18px where a chevron or filter button sits.
      const padding = type === "dropdown" || (settings.filterOn && r === 0) ? 24 : 12;
      width = Math.max(width, measure(text, style?.fontSize ?? 13, bold, !!style?.italic) + padding + (type === "dropdown" ? 16 : 0));
    }
    next[c] = Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, Math.ceil(width) + 1));
  }
  if (next.every((w, i) => w === colWidths[i])) return;
  const sized = withSize({ ...gridOf(latest.props), colWidths: next });
  editor.markHistoryStoppingPoint("auto-fit table columns");
  editor.updateShape<TableShape>({ id: shapeId, type: "table", props: { w: sized.w, colWidths: sized.colWidths } });
}
