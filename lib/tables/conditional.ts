// Conditional formatting rules. Imported by bare Node in scripts/, so: relative imports with a
// .ts extension, no "@/" aliases, erasable TypeScript only.

import { cellKey, parseCellKey, shiftFormula } from "./formula.ts";
import type { Axis, Range } from "./grid.ts";
import { isCellColor, type CellColor } from "./styles.ts";

export type RuleKind = "gt" | "lt" | "between" | "eq" | "neq" | "contains" | "empty" | "notEmpty" | "formula";

export const RULE_KINDS: { id: RuleKind; label: string; values: 0 | 1 | 2 }[] = [
  { id: "gt", label: "Greater than", values: 1 },
  { id: "lt", label: "Less than", values: 1 },
  { id: "between", label: "Between", values: 2 },
  { id: "eq", label: "Equal to", values: 1 },
  { id: "neq", label: "Not equal to", values: 1 },
  { id: "contains", label: "Text contains", values: 1 },
  { id: "empty", label: "Is empty", values: 0 },
  { id: "notEmpty", label: "Is not empty", values: 0 },
  { id: "formula", label: "Custom formula", values: 1 },
];

export type RuleStyle = { fill?: CellColor; color?: CellColor; bold?: boolean };

export type ConditionalRule = {
  id: string;
  range: Range;
  kind: RuleKind;
  // The formula for "formula" rules; the first operand otherwise.
  value?: string;
  value2?: string;
  style: RuleStyle;
};

export type RuleEnv = {
  // The displayed text of a cell.
  display: (key: string) => string;
  // True when a formula (leading "=") evaluates to TRUE or a non-zero number.
  truthy: (formula: string) => boolean;
};

const isRange = (r: unknown): r is Range =>
  !!r &&
  typeof r === "object" &&
  ["c0", "c1", "r0", "r1"].every((k) => Number.isInteger((r as Record<string, unknown>)[k]));

// Stored rules are untyped JSON; anything malformed is dropped rather than breaking the table.
export function parseRules(raw: readonly unknown[] | undefined): ConditionalRule[] {
  const rules: ConditionalRule[] = [];
  for (const item of raw ?? []) {
    const r = item as Partial<ConditionalRule> | null;
    if (!r || typeof r.id !== "string" || !isRange(r.range)) continue;
    if (!RULE_KINDS.some((k) => k.id === r.kind)) continue;
    const style: RuleStyle = {};
    const s = (r.style ?? {}) as Record<string, unknown>;
    if (isCellColor(s.fill)) style.fill = s.fill;
    if (isCellColor(s.color)) style.color = s.color;
    if (s.bold === true) style.bold = true;
    const rule: ConditionalRule = { id: r.id, range: r.range, kind: r.kind as RuleKind, style };
    if (typeof r.value === "string") rule.value = r.value;
    if (typeof r.value2 === "string") rule.value2 = r.value2;
    rules.push(rule);
  }
  return rules;
}

// tldraw's JSON validator rejects undefined values, so drop them at every depth before saving.
export function cleanRules(rules: readonly ConditionalRule[]): ConditionalRule[] {
  return JSON.parse(JSON.stringify(rules));
}

const toNumber = (text: string | undefined) => {
  if (text === undefined || text.trim() === "") return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
};

const inRange = (r: Range, col: number, row: number) =>
  col >= r.c0 && col <= r.c1 && row >= r.r0 && row <= r.r1;

export function ruleMatches(rule: ConditionalRule, col: number, row: number, env: RuleEnv): boolean {
  if (!inRange(rule.range, col, row)) return false;
  const text = env.display(cellKey(col, row));
  switch (rule.kind) {
    case "empty":
      return text === "";
    case "notEmpty":
      return text !== "";
    case "contains":
      return !!rule.value && text.toLowerCase().includes(rule.value.toLowerCase());
    case "formula": {
      const formula = (rule.value ?? "").trim();
      if (!formula) return false;
      const text = formula.startsWith("=") ? formula : `=${formula}`;
      return env.truthy(shiftFormula(text, row - rule.range.r0, col - rule.range.c0));
    }
    case "eq":
    case "neq": {
      const a = toNumber(text);
      const b = toNumber(rule.value);
      const same = a !== null && b !== null ? a === b : text.toLowerCase() === (rule.value ?? "").toLowerCase();
      return rule.kind === "eq" ? same : !same;
    }
    default: {
      const n = toNumber(text);
      const a = toNumber(rule.value);
      if (n === null || a === null) return false;
      if (rule.kind === "gt") return n > a;
      if (rule.kind === "lt") return n < a;
      const b = toNumber(rule.value2);
      return b !== null && n >= Math.min(a, b) && n <= Math.max(a, b);
    }
  }
}

// The style of the first rule that matches the cell.
export function conditionalStyle(
  rules: readonly ConditionalRule[],
  col: number,
  row: number,
  env: RuleEnv,
): RuleStyle | undefined {
  for (const rule of rules) if (ruleMatches(rule, col, row, env)) return rule.style;
  return undefined;
}

function span(r: Range, axis: Axis): [number, number] {
  return axis === "col" ? [r.c0, r.c1] : [r.r0, r.r1];
}

function withSpan(r: Range, axis: Axis, lo: number, hi: number): Range {
  return axis === "col" ? { ...r, c0: lo, c1: hi } : { ...r, r0: lo, r1: hi };
}

function mapRanges(rules: readonly ConditionalRule[], axis: Axis, f: (lo: number, hi: number) => [number, number] | null) {
  const next: ConditionalRule[] = [];
  for (const rule of rules) {
    const [lo, hi] = span(rule.range, axis);
    const moved = f(lo, hi);
    if (moved) next.push({ ...rule, range: withSpan(rule.range, axis, moved[0], moved[1]) });
  }
  return next;
}

// Lines inserted inside a range widen it; at or before its first line they shift it.
export function insertRuleLines(rules: readonly ConditionalRule[], axis: Axis, at: number, count: number) {
  return mapRanges(rules, axis, (lo, hi) => (hi < at ? [lo, hi] : lo >= at ? [lo + count, hi + count] : [lo, hi + count]));
}

// A range shrinks around deleted lines; one that loses every line is dropped with its rule.
export function deleteRuleLines(rules: readonly ConditionalRule[], axis: Axis, start: number, end: number) {
  const count = end - start + 1;
  return mapRanges(rules, axis, (lo, hi) => {
    if (lo >= start && hi <= end) return null;
    return [lo < start ? lo : lo > end ? lo - count : start, hi < start ? hi : hi > end ? hi - count : start - 1];
  });
}

// A reorder that splits a range leaves the rule covering the lines' new bounding span.
export function moveRuleLines(rules: readonly ConditionalRule[], axis: Axis, newIndex: (index: number) => number) {
  return mapRanges(rules, axis, (lo, hi) => {
    let min = Infinity;
    let max = -Infinity;
    for (let i = lo; i <= hi; i++) {
      min = Math.min(min, newIndex(i));
      max = Math.max(max, newIndex(i));
    }
    return [min, max];
  });
}

export function parseRangeText(text: string, cols: number, rows: number): Range | null {
  const [a, b = a] = text.trim().replace(/\$/g, "").split(":");
  const p = parseCellKey(a.toUpperCase());
  const q = parseCellKey(b.toUpperCase());
  if (!p || !q) return null;
  const range = {
    c0: Math.min(p.col, q.col),
    c1: Math.max(p.col, q.col),
    r0: Math.min(p.row, q.row),
    r1: Math.max(p.row, q.row),
  };
  return range.r0 >= 0 && range.c1 < cols && range.r1 < rows ? range : null;
}
