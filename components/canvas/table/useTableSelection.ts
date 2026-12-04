import { useEffect } from "react";
import type { TLShapeId } from "@tldraw/tldraw";
import { useAppStore, type ActiveTable } from "@/stores/appStore";
import { span, type Axis, type MultiSelection, type Pos, type Range } from "@/lib/tables/grid";
import { expandToMerges, mergeAt, type Merge } from "@/lib/tables/merges";

const ORIGIN: Pos = { col: 0, row: 0 };

// Selection lives in the store's activeTable, owned by the table being edited.
export function useTableSelection(
  shapeId: TLShapeId,
  cols: number,
  rows: number,
  isEditing: boolean,
  merges: readonly Merge[],
) {
  const owned = useAppStore((s) => (s.activeTable?.shapeId === shapeId ? s.activeTable : null));
  const anchorPos = owned?.anchor ?? ORIGIN;
  const focusPos = owned?.focus ?? ORIGIN;
  const multi = owned?.multi ?? null;

  useEffect(() => {
    if (!isEditing) return;
    const state = useAppStore.getState();
    if (state.activeTable?.shapeId !== shapeId) {
      state.setActiveTable({ shapeId, anchor: ORIGIN, focus: ORIGIN, multi: null });
    }
    // Only clear it if it's still this table's: moving straight from one table to
    // another can run the first one's cleanup after the second has claimed it.
    return () => {
      const current = useAppStore.getState();
      if (current.activeTable?.shapeId === shapeId) current.setActiveTable(null);
    };
  }, [isEditing, shapeId]);

  function write(patch: Partial<Omit<ActiveTable, "shapeId">>) {
    const { activeTable, setActiveTable } = useAppStore.getState();
    const base: ActiveTable =
      activeTable?.shapeId === shapeId ? activeTable : { shapeId, anchor: ORIGIN, focus: ORIGIN, multi: null };
    setActiveTable({ ...base, ...patch });
  }

  function clamp(pos: Pos): Pos {
    return {
      col: Math.max(0, Math.min(cols - 1, pos.col)),
      row: Math.max(0, Math.min(rows - 1, pos.row)),
    };
  }
  // Structural edits can shrink the grid under a stale selection.
  // A merge is one cell: the anchor snaps to its top-left and the range grows to cover it.
  const anchorClamped = clamp(anchorPos);
  const anchorMerge = mergeAt(merges, anchorClamped.col, anchorClamped.row);
  const selected = anchorMerge ? { col: anchorMerge.c0, row: anchorMerge.r0 } : anchorClamped;
  const focused = clamp(focusPos);
  const range: Range = expandToMerges(merges, {
    c0: Math.min(selected.col, focused.col),
    c1: Math.max(selected.col, focused.col),
    r0: Math.min(selected.row, focused.row),
    r1: Math.max(selected.row, focused.row),
  });

  const setAnchorRaw = (anchor: Pos) => write({ anchor });
  const setFocus = (focus: Pos) => write({ focus });
  const setMulti = (next: MultiSelection | null) => write({ multi: next });

  function setAnchor(pos: Pos) {
    write({ anchor: pos, multi: null });
  }

  function select(pos: Pos, extend = false) {
    write(extend ? { multi: null, focus: pos } : { anchor: pos, multi: null, focus: pos });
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
      write({ anchor: cell, focus: cell, multi: null });
      return;
    }
    const main = next[next.length - 1];
    write({
      anchor: { col: main.c0, row: main.r0 },
      focus: { col: main.c1, row: main.r1 },
      multi: next.length > 1 ? { axis, ranges: next.slice(0, -1) } : null,
    });
  }

  return {
    clamp,
    selected,
    focused,
    range,
    multi,
    allRanges,
    inSelection,
    lineSelected,
    selectedIndices,
    setAnchor,
    setAnchorRaw,
    setFocus,
    setMulti,
    select,
    toggleLine,
  };
}
