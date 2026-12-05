// Pure helpers for composing formulas (suggestions, pointing at cells) and the selection summary.
// Imported by bare Node in scripts/, so: relative imports with a .ts extension, no "@/" aliases.

import { FUNCTION_LIST, cellKey, columnLabel } from "./formula.ts";
import type { Pos, Range } from "./grid.ts";
import { mergeAt, type Merge } from "./merges.ts";

export type FunctionInfo = { name: string; signature: string };
export type Suggestions = { start: number; end: number; items: FunctionInfo[] };

const insideString = (head: string) => (head.match(/"/g)?.length ?? 0) % 2 === 1;

// Functions whose name starts with the word being typed at the caret of a formula.
export function suggestFunctions(
  text: string,
  caret: number,
  list: readonly FunctionInfo[] = FUNCTION_LIST,
): Suggestions | null {
  if (!text.startsWith("=")) return null;
  const head = text.slice(0, caret);
  if (insideString(head)) return null;
  const word = /[A-Za-z][A-Za-z0-9.]*$/.exec(head);
  if (!word || word.index < 1 || /[A-Za-z0-9_.$!#]/.test(head[word.index - 1])) return null;
  const prefix = word[0].toUpperCase();
  const items = list.filter((f) => f.name.startsWith(prefix));
  return items.length ? { start: word.index, end: caret, items } : null;
}

export function applySuggestion(text: string, s: Suggestions, name: string): { text: string; caret: number } {
  const open = text[s.end] === "(" ? "" : "(";
  const insert = name + open;
  return {
    text: text.slice(0, s.start) + insert + text.slice(s.end),
    caret: s.start + name.length + 1,
  };
}

export function refLabel(a: Pos, b: Pos): string {
  const from = `${columnLabel(Math.min(a.col, b.col))}${Math.min(a.row, b.row) + 1}`;
  if (a.col === b.col && a.row === b.row) return from;
  return `${from}:${columnLabel(Math.max(a.col, b.col))}${Math.max(a.row, b.row) + 1}`;
}

export type TextSpan = { start: number; end: number };

// A reference can be pointed in after an operator, an opening bracket, a comma or "=", or in
// place of a reference that pointing just inserted.
export function canPointAt(text: string, caret: number, replace?: TextSpan | null): boolean {
  if (!text.startsWith("=") || caret < 1) return false;
  if (replace && replace.end === caret && replace.start >= 1) return true;
  const head = text.slice(0, caret);
  if (insideString(head)) return false;
  const last = head.trimEnd().slice(-1);
  return last !== "" && "=(,+-*/&<>^:".includes(last);
}

export function insertRef(text: string, caret: number, label: string, replace?: TextSpan | null) {
  const start = replace && replace.end === caret ? replace.start : caret;
  const end = caret;
  return {
    text: text.slice(0, start) + label + text.slice(end),
    caret: start + label.length,
    span: { start, end: start + label.length },
  };
}

export type SelectionSummary = { sum: number; average: number | null; count: number };

// Sum and average cover numeric cells; count covers every non-empty cell. Null for a single cell.
export function summarizeSelection(
  ranges: readonly Range[],
  display: (key: string) => string,
  merges: readonly Merge[] = [],
): SelectionSummary | null {
  const seen = new Set<string>();
  let cells = 0;
  let sum = 0;
  let numeric = 0;
  let count = 0;
  for (const r of ranges) {
    for (let row = r.r0; row <= r.r1; row++) {
      for (let col = r.c0; col <= r.c1; col++) {
        const key = cellKey(col, row);
        if (seen.has(key)) continue;
        seen.add(key);
        const m = mergeAt(merges, col, row);
        if (m && (m.c0 !== col || m.r0 !== row)) continue;
        cells++;
        const text = display(key).trim();
        if (text === "") continue;
        count++;
        const n = Number(text);
        if (Number.isFinite(n)) {
          sum += n;
          numeric++;
        }
      }
    }
  }
  if (cells < 2) return null;
  return { sum, average: numeric ? sum / numeric : null, count };
}

// Set while a drag or click is pointing a reference into a formula, so the input losing focus to
// it doesn't commit the edit.
let pointing = false;
export const setPointing = (on: boolean) => {
  pointing = on;
};
export const isPointing = () => pointing;
