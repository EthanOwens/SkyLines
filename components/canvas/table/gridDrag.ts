import type { Editor, TLShapeId } from "@tldraw/tldraw";
import type { TableShape } from "../TableShape";
import { applyGrid, gridOf } from "@/lib/tables/actions";
import { cellKey } from "@/lib/tables/formula";
import { MIN_COL_WIDTH, MIN_ROW_HEIGHT, moveLines, sum, withSize, type Axis, type Pos } from "@/lib/tables/grid";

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
    applyGrid(editor, shapeId, moveLines(gridOf(current.props), axis, start, end, to), `move table ${axis}`);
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
