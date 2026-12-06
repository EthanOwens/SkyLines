// Pure fill-handle logic. Imported by bare Node in scripts/, so: relative imports with a
// .ts extension, no "@/" aliases, erasable TypeScript only.

import { cellKey, shiftFormula } from "./formula.ts";
import type { Axis, Pos, Range } from "./grid.ts";
import type { CellStyle } from "./styles.ts";

const DAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAYS_FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_FULL = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
// Full names first so a lone "May" continues with "June".
const NAME_LISTS = [DAYS_FULL, MONTHS_FULL, DAYS_SHORT, MONTHS_SHORT];

const DAY_MS = 86_400_000;

const isFormula = (v: string) => v.startsWith("=");

function parseNumber(v: string): number | null {
  const t = v.trim();
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}

const formatNumber = (n: number) => String(Math.round(n * 1e10) / 1e10);

// The step shared by every consecutive pair, or null when the steps differ.
function constantStep(values: number[], same = (a: number, b: number) => Math.abs(a - b) < 1e-9): number | null {
  const step = values[1] - values[0];
  for (let i = 2; i < values.length; i++) if (!same(values[i] - values[i - 1], step)) return null;
  return step;
}

function numberSeries(source: string[]) {
  if (source.length < 2) return null;
  const nums = source.map(parseNumber);
  if (nums.some((n) => n === null)) return null;
  const values = nums as number[];
  const step = constantStep(values);
  if (step === null) return null;
  const last = values[values.length - 1];
  return (k: number) => formatNumber(last + step * k);
}

function textNumberSeries(source: string[], dir: number) {
  const parts = source.map((v) => /^([\s\S]*\D)(\d+)$/.exec(v));
  if (parts.some((p) => !p || !p[1].trim())) return null;
  const matches = parts as RegExpExecArray[];
  const prefix = matches[0][1];
  if (matches.some((m) => m[1] !== prefix)) return null;
  const nums = matches.map((m) => Number(m[2]));
  const step = nums.length < 2 ? dir : constantStep(nums);
  if (step === null) return null;
  const lastDigits = matches[matches.length - 1][2];
  const width = lastDigits.length > 1 && lastDigits.startsWith("0") ? lastDigits.length : 0;
  const last = nums[nums.length - 1];
  return (k: number) => {
    const n = last + step * k;
    return prefix + (n >= 0 ? String(n).padStart(width, "0") : String(n));
  };
}

function caseOf(value: string): "upper" | "lower" | "title" {
  if (value === value.toUpperCase() && value !== value.toLowerCase()) return "upper";
  if (value === value.toLowerCase()) return "lower";
  return "title";
}

function nameSeries(source: string[], dir: number) {
  const lowered = source.map((v) => v.trim().toLowerCase());
  for (const list of NAME_LISTS) {
    const lowerList = list.map((n) => n.toLowerCase());
    const idx = lowered.map((v) => lowerList.indexOf(v));
    if (idx.some((i) => i < 0)) continue;
    const size = list.length;
    const mod = (n: number) => ((n % size) + size) % size;
    const step = idx.length < 2 ? mod(dir) : mod(idx[1] - idx[0]);
    if (idx.some((v, i) => i >= 2 && mod(v - idx[i - 1]) !== step)) return null;
    const style = caseOf(source[source.length - 1].trim());
    const last = idx[idx.length - 1];
    return (k: number) => {
      const name = list[mod(last + step * k)];
      return style === "upper" ? name.toUpperCase() : style === "lower" ? name.toLowerCase() : name;
    };
  }
  return null;
}

function parseIso(v: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const ms = Date.UTC(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10)));
  return formatIso(ms) === v ? ms : null;
}

function formatIso(ms: number) {
  const d = new Date(ms);
  const year = d.getUTCFullYear();
  if (Number.isNaN(year) || year < 0 || year > 9999) return "";
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(year, 4)}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

function dateSeries(source: string[], dir: number) {
  const times = source.map(parseIso);
  if (times.some((t) => t === null)) return null;
  const values = times as number[];
  const step = values.length < 2 ? DAY_MS * dir : constantStep(values);
  if (step === null) return null;
  const last = values[values.length - 1];
  return (k: number) => formatIso(last + step * k);
}

// The value k steps (k >= 1) past the end of `source`, or null when there is no series to continue.
function seriesOf(source: string[], dir: number): ((k: number) => string) | null {
  if (source.some((v) => v === "" || isFormula(v))) return null;
  if (source.length === 1 && parseNumber(source[0]) !== null) return null;
  // Dates end in digits too, so an irregular run of them must not fall through to "text ending in a number".
  if (source.every((v) => parseIso(v) !== null)) return dateSeries(source, dir);
  return numberSeries(source) ?? nameSeries(source, dir) ?? textNumberSeries(source, dir);
}

export type FillSource = { value: string; index: number };
export type Filled = { value: string; from: number };

// Extends one line of cells. `source` runs in travel order, ending next to the targets, and carries
// each cell's real line index so copied formulas shift by the real distance; `targets` are the line
// indices to fill, nearest first. `from` is the position in `source` a value (and its style) came from.
export function extendLine(
  source: FillSource[],
  targets: number[],
  copyOnly: boolean,
  axis: Axis,
  reverse = false,
): Filled[] {
  const series = copyOnly ? null : seriesOf(source.map((s) => s.value), reverse ? -1 : 1);
  return targets.map((target, k) => {
    const from = k % source.length;
    if (series) {
      const value = series(k + 1);
      if (value !== "") return { value, from };
    }
    const { value, index } = source[from];
    const delta = target - index;
    return {
      value: isFormula(value) ? (axis === "row" ? shiftFormula(value, delta, 0) : shiftFormula(value, 0, delta)) : value,
      from,
    };
  });
}

export type FillArgs = {
  cells: Record<string, string>;
  styles: Record<string, CellStyle>;
  source: Range;
  // "row" fills down or up through rows, "col" right or left through columns.
  axis: Axis;
  reverse: boolean;
  // Visible line indices of the source, ascending, and of the targets, nearest the source first.
  sourceLines: number[];
  targetLines: number[];
  copyOnly: boolean;
};

export function fillRange({ cells, styles, source, axis, reverse, sourceLines, targetLines, copyOnly }: FillArgs) {
  const nextCells = { ...cells };
  const nextStyles = { ...styles };
  const order = reverse ? [...sourceLines].reverse() : sourceLines;
  const [from, to] = axis === "row" ? [source.c0, source.c1] : [source.r0, source.r1];
  const keyAt = (line: number, across: number) => (axis === "row" ? cellKey(across, line) : cellKey(line, across));
  for (let across = from; across <= to; across++) {
    const line = order.map((index) => ({ index, value: cells[keyAt(index, across)] ?? "" }));
    extendLine(line, targetLines, copyOnly, axis, reverse).forEach(({ value, from: origin }, k) => {
      const key = keyAt(targetLines[k], across);
      if (value === "") delete nextCells[key];
      else nextCells[key] = value;
      const style = styles[keyAt(order[origin], across)];
      if (style) nextStyles[key] = style;
      else delete nextStyles[key];
    });
  }
  return { cells: nextCells, styles: nextStyles };
}

// Which way a drag from the source range's handle to `to` fills: along the axis it overshoots the
// range by most (rows on a tie). `last` is the far edge line; it can lie beyond the grid.
export type FillPlan = { axis: Axis; reverse: boolean; last: number };

export function planFill(source: Range, to: Pos): FillPlan | null {
  const past = (v: number, lo: number, hi: number) => (v > hi ? v - hi : v < lo ? v - lo : 0);
  const dRow = past(to.row, source.r0, source.r1);
  const dCol = past(to.col, source.c0, source.c1);
  if (dRow === 0 && dCol === 0) return null;
  return Math.abs(dRow) >= Math.abs(dCol)
    ? { axis: "row", reverse: dRow < 0, last: to.row }
    : { axis: "col", reverse: dCol < 0, last: to.col };
}

// The cells a plan fills, with `last` clamped to 0..limit.
export function fillTarget(source: Range, plan: FillPlan, limit: number): Range {
  const last = Math.max(0, Math.min(limit, plan.last));
  if (plan.axis === "row") {
    return plan.reverse ? { ...source, r0: last, r1: source.r0 - 1 } : { ...source, r0: source.r1 + 1, r1: last };
  }
  return plan.reverse ? { ...source, c0: last, c1: source.c0 - 1 } : { ...source, c0: source.c1 + 1, c1: last };
}
