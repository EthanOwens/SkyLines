// Pure merged-cell helpers. Imported by bare Node in scripts/, so: relative imports with a
// .ts extension, no "@/" aliases, erasable TypeScript only.

import type { Axis, Range } from "./grid.ts";

// Inclusive range; the top-left cell (c0, r0) holds the merged cell's value and style.
export type Merge = Range;

export function mergeAt(merges: readonly Merge[], col: number, row: number): Merge | undefined {
  return merges.find((m) => col >= m.c0 && col <= m.c1 && row >= m.r0 && row <= m.r1);
}

function intersects(a: Range, b: Range) {
  return a.c0 <= b.c1 && a.c1 >= b.c0 && a.r0 <= b.r1 && a.r1 >= b.r0;
}

// Grows the range until it fully contains every merge it touches.
export function expandToMerges(merges: readonly Merge[], range: Range): Range {
  let next = { ...range };
  for (let changed = true; changed; ) {
    changed = false;
    for (const m of merges) {
      if (!intersects(m, next)) continue;
      const grown = {
        c0: Math.min(next.c0, m.c0),
        c1: Math.max(next.c1, m.c1),
        r0: Math.min(next.r0, m.r0),
        r1: Math.max(next.r1, m.r1),
      };
      if (grown.c0 !== next.c0 || grown.c1 !== next.c1 || grown.r0 !== next.r0 || grown.r1 !== next.r1) {
        next = grown;
        changed = true;
      }
    }
  }
  return next;
}

// What a merge of the selection would cover, or null when there is nothing to merge.
export function mergeTarget(merges: readonly Merge[], range: Range): Range | null {
  const target = expandToMerges(merges, range);
  if (target.c0 === target.c1 && target.r0 === target.r1) return null;
  const same = merges.some(
    (m) => m.c0 === target.c0 && m.c1 === target.c1 && m.r0 === target.r0 && m.r1 === target.r1,
  );
  return same ? null : target;
}

// Merges the range, replacing any merge it overlaps. A single cell is not a merge.
export function addMerge(merges: readonly Merge[], range: Range): Merge[] {
  const kept = merges.filter((m) => !intersects(m, range));
  const single = range.c0 === range.c1 && range.r0 === range.r1;
  return single ? kept : [...kept, { c0: range.c0, r0: range.r0, c1: range.c1, r1: range.r1 }];
}

export function removeMergesIn(merges: readonly Merge[], ranges: readonly Range[]): Merge[] {
  return merges.filter((m) => !ranges.some((r) => intersects(m, r)));
}

const isSingle = (m: Merge) => m.c0 === m.c1 && m.r0 === m.r1;

function span(m: Merge, axis: Axis): [number, number] {
  return axis === "col" ? [m.c0, m.c1] : [m.r0, m.r1];
}

function withSpan(m: Merge, axis: Axis, lo: number, hi: number): Merge {
  return axis === "col" ? { ...m, c0: lo, c1: hi } : { ...m, r0: lo, r1: hi };
}

// Lines inserted inside a merge widen it; at or before its first line they shift it.
export function insertMerges(merges: readonly Merge[], axis: Axis, at: number, count: number): Merge[] {
  return merges.map((m) => {
    const [lo, hi] = span(m, axis);
    if (hi < at) return m;
    if (lo >= at) return withSpan(m, axis, lo + count, hi + count);
    return withSpan(m, axis, lo, hi + count);
  });
}

// Deleting a merge's first line removes it; other deletions shrink or shift it.
export function deleteMerges(merges: readonly Merge[], axis: Axis, start: number, end: number): Merge[] {
  const count = end - start + 1;
  const result: Merge[] = [];
  for (const m of merges) {
    const [lo, hi] = span(m, axis);
    if (lo >= start && lo <= end) continue;
    const next =
      lo > end
        ? withSpan(m, axis, lo - count, hi - count)
        : hi < start
          ? m
          : withSpan(m, axis, lo, hi <= end ? start - 1 : hi - count);
    if (!isSingle(next)) result.push(next);
  }
  return result;
}

// A merge survives a reorder only if its lines stay together and in order.
export function moveMerges(merges: readonly Merge[], axis: Axis, newIndex: (index: number) => number): Merge[] {
  const result: Merge[] = [];
  for (const m of merges) {
    const [lo, hi] = span(m, axis);
    const first = newIndex(lo);
    let intact = true;
    for (let i = lo; i <= hi; i++) if (newIndex(i) !== first + (i - lo)) intact = false;
    if (intact) result.push(withSpan(m, axis, first, first + (hi - lo)));
  }
  return result;
}

// True when any covered cell other than the top-left holds a value.
export function hasHiddenContent(cells: Record<string, string>, range: Range, key: (col: number, row: number) => string) {
  for (let r = range.r0; r <= range.r1; r++) {
    for (let c = range.c0; c <= range.c1; c++) {
      if ((c !== range.c0 || r !== range.r0) && cells[key(c, r)] !== undefined) return true;
    }
  }
  return false;
}
