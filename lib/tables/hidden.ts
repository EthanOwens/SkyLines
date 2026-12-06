// Hidden row and column indices. Imported by bare Node in scripts/, so: relative imports with a
// .ts extension, no "@/" aliases, erasable TypeScript only.

function remap(list: readonly number[], map: (index: number) => number | null): number[] {
  const out = new Set<number>();
  for (const i of list) {
    const moved = map(i);
    if (moved !== null) out.add(moved);
  }
  return [...out].sort((a, b) => a - b);
}

export const insertHidden = (list: readonly number[], at: number, count: number) =>
  remap(list, (i) => (i >= at ? i + count : i));

export const deleteHidden = (list: readonly number[], start: number, end: number) =>
  remap(list, (i) => (i < start ? i : i <= end ? null : i - (end - start + 1)));

export const moveHidden = (list: readonly number[], newIndex: (index: number) => number) => remap(list, newIndex);

// Contiguous runs of hidden indices, as [first, last] pairs.
export function hiddenRuns(list: readonly number[]): [number, number][] {
  const runs: [number, number][] = [];
  for (const i of [...new Set(list)].sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last && last[1] === i - 1) last[1] = i;
    else runs.push([i, i]);
  }
  return runs;
}

// The hidden list with `indices` added, or removed when `hide` is false. Out-of-range entries are dropped.
export function setHidden(list: readonly number[], indices: readonly number[], hide: boolean, count: number): number[] {
  const next = new Set(list.filter((i) => i >= 0 && i < count));
  for (const i of indices) {
    if (hide) next.add(i);
    else next.delete(i);
  }
  return [...next].sort((a, b) => a - b);
}
