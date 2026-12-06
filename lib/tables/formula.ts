// Spreadsheet formula engine for table cells. Pure functions; results are only
// computed for display and never stored.

export type CellMap = Record<string, string>;
export type CellPos = { col: number; row: number };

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

export function parseCellKey(key: string): CellPos | null {
  const m = /^([A-Z]+)(\d+)$/.exec(key);
  if (!m) return null;
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) - 1 };
}

type ErrorCode = "#ERROR!" | "#REF!" | "#DIV/0!" | "#CYCLE!" | "#VALUE!" | "#NAME?" | "#N/A";

// Thrown only while tokenizing and parsing; evaluation reports errors as values.
class FormulaError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
  }
}

type FormulaErr = { err: ErrorCode };
// null is a blank cell: 0 or "" depending on context.
type Value = number | string | boolean | null | FormulaErr;

const err = (code: ErrorCode): FormulaErr => ({ err: code });
const isErr = (v: unknown): v is FormulaErr => typeof v === "object" && v !== null && "err" in v;

// A table prefix: stored as an id (`[[tbl:<id>]]!`), typed as a name (`Budget!`, `'My Table'!`).
export type TableTok = { id: string } | { name: string };

// Another table's cells for cross-table references.
export type TableData = { cells: CellMap; cols: number; rows: number };
export type TableEnv = {
  byId: (id: string) => TableData | null;
  byName: (name: string) => { id: string; data: TableData } | null;
  // undefined while the table index is still loading.
  nameOf: (id: string) => string | null | undefined;
};

type Token = { s: number; e: number } & (
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "ref"; col: number; row: number; colAbs: boolean; rowAbs: boolean; table?: TableTok; ps?: number }
  | { t: "name"; v: string }
  | { t: "err" }
  | { t: "op"; v: string }
);

// The lookahead keeps `Name!` from matching anywhere but in front of a reference.
const TABLE_PREFIXES: [RegExp, (m: RegExpExecArray) => TableTok][] = [
  [/\[\[tbl:([A-Za-z0-9_-]+)\]\]!(?=[$A-Za-z])/y, (m) => ({ id: m[1] })],
  [/'((?:[^']|'')+)'!(?=[$A-Za-z])/y, (m) => ({ name: m[1].replace(/''/g, "'") })],
  [/([A-Za-z_][A-Za-z0-9_]*)!(?=[$A-Za-z])/y, (m) => ({ name: m[1] })],
];

function matchTablePrefix(src: string, at: number): { table: TableTok; length: number } | null {
  for (const [re, make] of TABLE_PREFIXES) {
    re.lastIndex = at;
    const m = re.exec(src);
    if (m) return { table: make(m), length: m[0].length };
  }
  return null;
}

const OPERATORS = ["<>", "<=", ">=", "+", "-", "*", "/", "(", ")", ",", ":", "=", "<", ">", "&", "%"];

// Lenient mode (used for rewriting references) skips what it can't read instead of throwing.
function tokenize(src: string, lenient = false): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let pending: { table: TableTok; ps: number } | null = null;
  while (i < src.length) {
    const ch = src[i];
    const s = i;
    const prefix = /[A-Za-z_'[]/.test(ch) ? matchTablePrefix(src, i) : null;
    if (prefix) {
      pending = { table: prefix.table, ps: i };
      i += prefix.length;
    } else if (/\s/.test(ch)) {
      i++;
    } else if (ch === '"') {
      let v = "";
      i++;
      let closed = false;
      while (i < src.length) {
        if (src[i] === '"' && src[i + 1] === '"') {
          v += '"';
          i += 2;
        } else if (src[i] === '"') {
          closed = true;
          i++;
          break;
        } else {
          v += src[i++];
        }
      }
      if (!closed && !lenient) throw new FormulaError("#ERROR!");
      tokens.push({ t: "str", v, s, e: i });
    } else if (/[0-9.]/.test(ch)) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
      if (!m) {
        if (!lenient) throw new FormulaError("#ERROR!");
        i++;
        continue;
      }
      i += m[0].length;
      tokens.push({ t: "num", v: Number(m[0]), s, e: i });
    } else if (/[A-Za-z$]/.test(ch)) {
      // `$` before the column and/or row pins that part of a reference.
      const m = /^(\$?)([A-Za-z]+)(?:(\$)(\d+)|(\d*))/.exec(src.slice(i));
      const colAbs = !!m?.[1];
      const rowAbs = !!m?.[3];
      const word = m ? (m[2] + (m[4] ?? m[5])).toUpperCase() : "";
      if (m) i += m[0].length;
      const cell = /^([A-Z]+)(\d+)$/.exec(word);
      const pos = cell && src[i] !== "(" ? parseCellKey(word) : null;
      const tbl = pending;
      pending = null;
      if (tbl && !pos && !lenient) throw new FormulaError("#ERROR!");
      if (!m || ((colAbs || rowAbs) && (!cell || src[i] === "("))) {
        if (!lenient) throw new FormulaError("#ERROR!");
        if (!m) i++;
        else tokens.push({ t: "name", v: word, s, e: i });
      } else if (cell && src[i] !== "(" && (!pos || pos.row < 0)) {
        if (!lenient) throw new FormulaError("#REF!");
        tokens.push({ t: "name", v: word, s, e: i });
      } else if (pos) {
        tokens.push({ t: "ref", ...pos, colAbs, rowAbs, s, e: i, ...(tbl && { table: tbl.table, ps: tbl.ps }) });
      } else {
        tokens.push({ t: "name", v: word, s, e: i });
      }
    } else if (src.startsWith("#REF!", i)) {
      i += 5;
      tokens.push({ t: "err", s, e: i });
    } else {
      const op = OPERATORS.find((o) => src.startsWith(o, i));
      if (op) {
        i += op.length;
        tokens.push({ t: "op", v: op, s, e: i });
      } else if (lenient) {
        i++;
      } else {
        throw new FormulaError("#ERROR!");
      }
    }
  }
  return tokens;
}

type Node =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "bool"; v: boolean }
  | { t: "ref"; col: number; row: number; table?: TableTok }
  | { t: "range"; a: CellPos; b: CellPos; table?: TableTok }
  | { t: "err"; code: ErrorCode }
  | { t: "neg"; x: Node }
  | { t: "pct"; x: Node }
  | { t: "bin"; op: string; l: Node; r: Node }
  | { t: "call"; name: string; args: Node[] };

const COMPARISONS = ["=", "<>", "<", ">", "<=", ">="];

function parse(tokens: Token[]): Node {
  let i = 0;
  const isOp = (v: string) => {
    const tok = tokens[i];
    return tok?.t === "op" && tok.v === v;
  };
  const fail = (): never => {
    throw new FormulaError("#ERROR!");
  };
  const binary = (ops: string[], next: () => Node) => (): Node => {
    let left = next();
    while (ops.some(isOp)) {
      const op = (tokens[i++] as { v: string }).v;
      left = { t: "bin", op, l: left, r: next() };
    }
    return left;
  };

  function unary(): Node {
    if (isOp("-")) {
      i++;
      return { t: "neg", x: unary() };
    }
    if (isOp("+")) {
      i++;
      return unary();
    }
    return postfix();
  }
  function postfix(): Node {
    let node = primary();
    while (isOp("%")) {
      i++;
      node = { t: "pct", x: node };
    }
    return node;
  }
  const term = binary(["*", "/"], unary);
  const additive = binary(["+", "-"], term);
  const concat = binary(["&"], additive);
  const expr = binary(COMPARISONS, concat);

  function primary(): Node {
    const tok = tokens[i++];
    if (!tok) return fail();
    if (tok.t === "num") return { t: "num", v: tok.v };
    if (tok.t === "str") return { t: "str", v: tok.v };
    if (tok.t === "err") return { t: "err", code: "#REF!" };
    if (tok.t === "ref") {
      if (isOp(":")) {
        i++;
        const end = tokens[i++];
        if (!end || end.t !== "ref" || end.table) return fail();
        return { t: "range", a: tok, b: end, table: tok.table };
      }
      return { t: "ref", col: tok.col, row: tok.row, table: tok.table };
    }
    if (tok.t === "name") {
      if (!isOp("(")) {
        if (tok.v === "TRUE" || tok.v === "FALSE") return { t: "bool", v: tok.v === "TRUE" };
        return { t: "err", code: "#NAME?" };
      }
      i++;
      const args: Node[] = [];
      if (!isOp(")")) {
        args.push(expr());
        while (isOp(",")) {
          i++;
          args.push(expr());
        }
      }
      if (!isOp(")")) return fail();
      i++;
      return { t: "call", name: tok.v, args };
    }
    if (tok.v === "(") {
      const inner = expr();
      if (!isOp(")")) return fail();
      i++;
      return inner;
    }
    return fail();
  }

  const root = expr();
  if (i < tokens.length) fail();
  return root;
}

function numericText(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);

function isoSerial(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return (date.getTime() - EXCEL_EPOCH_MS) / 86_400_000;
}

function toNum(v: Value): number | FormulaErr {
  if (isErr(v)) return v;
  if (v === null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  return numericText(v) ?? isoSerial(v) ?? err("#VALUE!");
}

function toBool(v: Value): boolean | FormulaErr {
  if (isErr(v)) return v;
  if (v === null) return false;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  const upper = v.trim().toUpperCase();
  if (upper === "TRUE") return true;
  if (upper === "FALSE") return false;
  return err("#VALUE!");
}

function toText(v: Exclude<Value, FormulaErr>): string {
  if (v === null) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return formatNumber(v);
  return v;
}

function blankLike(v: Exclude<Value, FormulaErr>): number | string | boolean {
  return typeof v === "string" ? "" : typeof v === "boolean" ? false : 0;
}

// Numbers sort before text, text before booleans; text compares case-insensitively.
function compare(l: Exclude<Value, FormulaErr>, r: Exclude<Value, FormulaErr>): number {
  const a = l ?? blankLike(r);
  const b = r ?? blankLike(l);
  const rank = (v: number | string | boolean) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  const x = typeof a === "string" ? a.toLowerCase() : Number(a);
  const y = typeof b === "string" ? (b as string).toLowerCase() : Number(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "#ERROR!";
  return String(parseFloat(n.toFixed(10)));
}

function displayValue(v: Value): string {
  if (isErr(v)) return v.err;
  if (v === null) return "0";
  if (typeof v === "number") return formatNumber(v);
  return toText(v);
}

// Functions get their argument nodes so they can evaluate lazily.
type FormulaContext = {
  value: (node: Node) => Value;
  range: (node: Node & { t: "range" }) => Value[] | FormulaErr;
  now: (withTime: boolean) => number;
};
type FormulaFunction = (args: Node[], ctx: FormulaContext) => Value;

// Excel semantics: cells in ranges and single references only count when numeric; direct
// arguments are coerced, and text that isn't a number is #VALUE!.
function gatherNumbers(args: Node[], ctx: FormulaContext, skipErrors: boolean): number[] | FormulaErr {
  const out: number[] = [];
  const add = (v: Value, direct: boolean): FormulaErr | null => {
    if (isErr(v)) return skipErrors ? null : v;
    if (!direct) {
      if (typeof v === "number") out.push(v);
      return null;
    }
    if (v === null) return null;
    const n = toNum(v);
    if (isErr(n)) return skipErrors ? null : n;
    out.push(n);
    return null;
  };
  for (const arg of args) {
    if (arg.t === "range") {
      const cells = ctx.range(arg);
      if (isErr(cells)) return cells;
      for (const v of cells) {
        const e = add(v, false);
        if (e) return e;
      }
    } else {
      const e = add(ctx.value(arg), arg.t !== "ref");
      if (e) return e;
    }
  }
  return out;
}

function gatherBooleans(args: Node[], ctx: FormulaContext): boolean[] | FormulaErr {
  const out: boolean[] = [];
  for (const arg of args) {
    const inRange = arg.t === "range";
    const values = inRange ? ctx.range(arg) : [ctx.value(arg)];
    if (isErr(values)) return values;
    for (const v of values) {
      if (isErr(v)) return v;
      if (inRange || arg.t === "ref") {
        if (typeof v === "boolean") out.push(v);
        else if (typeof v === "number") out.push(v !== 0);
        continue;
      }
      const b = toBool(v);
      if (isErr(b)) return b;
      out.push(b);
    }
  }
  return out.length ? out : err("#VALUE!");
}

function numeric(fn: (values: number[]) => Value): FormulaFunction {
  return (args, ctx) => {
    const values = gatherNumbers(args, ctx, false);
    return isErr(values) ? values : fn(values);
  };
}

function asRange(node: Node): (Node & { t: "range" }) | null {
  if (node.t === "range") return node;
  return node.t === "ref" ? { t: "range", a: node, b: node, table: node.table } : null;
}

const rangeSize = (r: Node & { t: "range" }) => ({
  w: Math.abs(r.b.col - r.a.col) + 1,
  h: Math.abs(r.b.row - r.a.row) + 1,
});

// Splits a criteria argument such as ">5" or "<>x" into an operator and operand.
function parseCriteria(criteria: Exclude<Value, FormulaErr>) {
  if (typeof criteria !== "string") return { op: "=", operand: criteria === null ? "" : toText(criteria) };
  const m = /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(criteria)!;
  return { op: m[1] ?? "=", operand: m[2] };
}

function wildcardRegex(pattern: string): RegExp {
  const body = pattern
    .split(/(~[*?~]|[*?])/)
    .map((part) => {
      if (part === "*") return "[\\s\\S]*";
      if (part === "?") return "[\\s\\S]";
      return (/^~[*?~]$/.test(part) ? part[1] : part).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  return new RegExp(`^${body}$`, "i");
}

function criteriaMatcher(criteria: Exclude<Value, FormulaErr>): (v: Value) => boolean {
  const { op, operand } = parseCriteria(criteria);
  const n = numericText(operand);
  const test = (c: number) =>
    op === "=" ? c === 0 : op === "<>" ? c !== 0 : op === "<" ? c < 0 : op === ">" ? c > 0 : op === "<=" ? c <= 0 : c >= 0;
  if (n !== null) {
    return (v) => {
      if (isErr(v)) return false;
      if (typeof v === "number") return test(v < n ? -1 : v > n ? 1 : 0);
      return op === "<>";
    };
  }
  if (op === "=" || op === "<>") {
    const re = wildcardRegex(operand);
    return (v) => !isErr(v) && re.test(v === null ? "" : toText(v)) === (op === "=");
  }
  const target = operand.toLowerCase();
  return (v) => {
    if (isErr(v) || typeof v !== "string") return false;
    const s = v.toLowerCase();
    return test(s < target ? -1 : s > target ? 1 : 0);
  };
}

// Returns the values of the sum range lined up with the criteria range, plus the matches.
function conditional(args: Node[], ctx: FormulaContext): { matched: Value[] } | FormulaErr {
  if (args.length < 2 || args.length > 3) return err("#ERROR!");
  const criteriaRange = asRange(args[0]);
  if (!criteriaRange) return err("#VALUE!");
  const criteria = ctx.value(args[1]);
  if (isErr(criteria)) return criteria;
  const cells = ctx.range(criteriaRange);
  if (isErr(cells)) return cells;
  let values = cells;
  if (args.length === 3) {
    const sumRange = asRange(args[2]);
    if (!sumRange) return err("#VALUE!");
    const { w, h } = rangeSize(criteriaRange);
    const col = Math.min(sumRange.a.col, sumRange.b.col);
    const row = Math.min(sumRange.a.row, sumRange.b.row);
    const aligned = ctx.range({
      t: "range",
      a: { col, row },
      b: { col: col + w - 1, row: row + h - 1 },
      table: sumRange.table,
    });
    if (isErr(aligned)) return aligned;
    values = aligned;
  }
  const match = criteriaMatcher(criteria);
  return { matched: values.filter((_, i) => match(cells[i])) };
}

function lookupIndex(key: Value, keys: Value[], approximate: boolean): number {
  const rank = (v: Value) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
  let found = -1;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (isErr(k) || k === null || isErr(key) || key === null) continue;
    const c = compare(k, key);
    if (c === 0) return i;
    if (!approximate || rank(k) !== rank(key)) continue;
    if (c < 0) found = i;
    else break;
  }
  return approximate ? found : -1;
}

function round(n: number, digits: number): number {
  const factor = 10 ** digits;
  const shifted = Math.abs(n) * factor;
  if (!Number.isFinite(shifted)) return n;
  // The exponent string shift avoids binary error such as 2.345 * 100 = 234.49999.
  const text = String(Math.abs(n));
  const exact = text.includes("e") ? shifted : Number(`${text}e${digits}`);
  return Math.sign(n) * (Math.round(exact) / factor);
}

function oneText(fn: (s: string) => Value): FormulaFunction {
  return (args, ctx) => {
    if (args.length !== 1) return err("#ERROR!");
    const v = ctx.value(args[0]);
    return isErr(v) ? v : fn(toText(v));
  };
}

// Serial of the local calendar date; the fraction is the local time of day.
function localSerial(now: Date, withTime: boolean): number {
  const day = (Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - EXCEL_EPOCH_MS) / 86_400_000;
  if (!withTime) return day;
  return day + (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) / 86_400;
}

const VOLATILE = /\b(?:TODAY|NOW)\s*\(/i;

// True when a formula in the table must be recomputed as time passes.
export function usesVolatileFunctions(cells: CellMap): boolean {
  return Object.values(cells).some((text) => text.startsWith("=") && VOLATILE.test(text));
}

const total = (values: number[]) => values.reduce((a, b) => a + b, 0);

const FUNCTIONS = new Map<string, FormulaFunction>([
  ["SUM", numeric(total)],
  ["AVERAGE", numeric((v) => (v.length ? total(v) / v.length : err("#DIV/0!")))],
  ["MIN", numeric((v) => (v.length ? Math.min(...v) : 0))],
  ["MAX", numeric((v) => (v.length ? Math.max(...v) : 0))],
  [
    "COUNT",
    (args, ctx) => {
      const values = gatherNumbers(args, ctx, true);
      return isErr(values) ? values : values.length;
    },
  ],
  [
    "IF",
    (args, ctx) => {
      if (args.length < 2 || args.length > 3) return err("#ERROR!");
      const cond = toBool(ctx.value(args[0]));
      if (isErr(cond)) return cond;
      if (cond) return ctx.value(args[1]);
      return args.length === 3 ? ctx.value(args[2]) : false;
    },
  ],
  [
    "IFERROR",
    (args, ctx) => {
      if (args.length !== 2) return err("#ERROR!");
      const v = ctx.value(args[0]);
      return isErr(v) ? ctx.value(args[1]) : v;
    },
  ],
  [
    "AND",
    (args, ctx) => {
      const values = gatherBooleans(args, ctx);
      return isErr(values) ? values : values.every(Boolean);
    },
  ],
  [
    "OR",
    (args, ctx) => {
      const values = gatherBooleans(args, ctx);
      return isErr(values) ? values : values.some(Boolean);
    },
  ],
  ["ABS", (args, ctx) => {
    if (args.length !== 1) return err("#ERROR!");
    const n = toNum(ctx.value(args[0]));
    return isErr(n) ? n : Math.abs(n);
  }],
  ["ROUND", (args, ctx) => {
    if (args.length < 1 || args.length > 2) return err("#ERROR!");
    const n = toNum(ctx.value(args[0]));
    if (isErr(n)) return n;
    const d = args.length === 2 ? toNum(ctx.value(args[1])) : 0;
    return isErr(d) ? d : round(n, Math.trunc(d));
  }],
  ["SUMIF", (args, ctx) => {
    const r = conditional(args, ctx);
    return isErr(r) ? r : total(r.matched.filter((v): v is number => typeof v === "number"));
  }],
  ["COUNTIF", (args, ctx) => {
    if (args.length !== 2) return err("#ERROR!");
    const r = conditional(args, ctx);
    return isErr(r) ? r : r.matched.length;
  }],
  ["AVERAGEIF", (args, ctx) => {
    const r = conditional(args, ctx);
    if (isErr(r)) return r;
    const nums = r.matched.filter((v): v is number => typeof v === "number");
    return nums.length ? total(nums) / nums.length : err("#DIV/0!");
  }],
  ["VLOOKUP", (args, ctx) => {
    if (args.length < 3 || args.length > 4) return err("#ERROR!");
    const table = asRange(args[1]);
    if (!table) return err("#VALUE!");
    const key = ctx.value(args[0]);
    if (isErr(key)) return key;
    const index = toNum(ctx.value(args[2]));
    if (isErr(index)) return index;
    const approx = args.length === 4 ? toBool(ctx.value(args[3])) : true;
    if (isErr(approx)) return approx;
    const cells = ctx.range(table);
    if (isErr(cells)) return cells;
    const { w } = rangeSize(table);
    const colIndex = Math.trunc(index);
    if (colIndex < 1) return err("#VALUE!");
    if (colIndex > w) return err("#REF!");
    const keys = cells.filter((_, i) => i % w === 0);
    const hit = lookupIndex(key, keys, approx);
    return hit < 0 ? err("#N/A") : cells[hit * w + colIndex - 1];
  }],
  ["XLOOKUP", (args, ctx) => {
    if (args.length < 3 || args.length > 4) return err("#ERROR!");
    const from = asRange(args[1]);
    const to = asRange(args[2]);
    if (!from || !to) return err("#VALUE!");
    const key = ctx.value(args[0]);
    if (isErr(key)) return key;
    const keys = ctx.range(from);
    if (isErr(keys)) return keys;
    const results = ctx.range(to);
    if (isErr(results)) return results;
    if (keys.length !== results.length) return err("#VALUE!");
    const hit = lookupIndex(key, keys, false);
    if (hit >= 0) return results[hit];
    return args.length === 4 ? ctx.value(args[3]) : err("#N/A");
  }],
  ["CONCAT", (args, ctx) => {
    let out = "";
    for (const arg of args) {
      const values = arg.t === "range" ? ctx.range(arg) : [ctx.value(arg)];
      if (isErr(values)) return values;
      for (const v of values) {
        if (isErr(v)) return v;
        out += toText(v);
      }
    }
    return out;
  }],
  ["LEN", oneText((s) => s.length)],
  ["UPPER", oneText((s) => s.toUpperCase())],
  ["LOWER", oneText((s) => s.toLowerCase())],
  ["TODAY", (args, ctx) => (args.length ? err("#ERROR!") : ctx.now(false))],
  ["NOW", (args, ctx) => (args.length ? err("#ERROR!") : ctx.now(true))],
  [
    "NOT",
    (args, ctx) => {
      if (args.length !== 1) return err("#ERROR!");
      const b = toBool(ctx.value(args[0]));
      return isErr(b) ? b : !b;
    },
  ],
]);

const SIGNATURES: Record<string, string> = {
  SUM: "SUM(number1, [number2, ...])",
  AVERAGE: "AVERAGE(number1, [number2, ...])",
  MIN: "MIN(number1, [number2, ...])",
  MAX: "MAX(number1, [number2, ...])",
  COUNT: "COUNT(value1, [value2, ...])",
  IF: "IF(condition, if_true, [if_false])",
  IFERROR: "IFERROR(value, value_if_error)",
  AND: "AND(logical1, [logical2, ...])",
  OR: "OR(logical1, [logical2, ...])",
  NOT: "NOT(logical)",
  ABS: "ABS(number)",
  ROUND: "ROUND(number, [digits])",
  SUMIF: "SUMIF(range, criteria, [sum_range])",
  COUNTIF: "COUNTIF(range, criteria)",
  AVERAGEIF: "AVERAGEIF(range, criteria, [average_range])",
  VLOOKUP: "VLOOKUP(key, range, index, [approximate])",
  XLOOKUP: "XLOOKUP(key, lookup_range, result_range, [if_not_found])",
  CONCAT: "CONCAT(text1, [text2, ...])",
  LEN: "LEN(text)",
  UPPER: "UPPER(text)",
  LOWER: "LOWER(text)",
  TODAY: "TODAY()",
  NOW: "NOW()",
};

// Every registered function with its one-line signature, for the formula editor's suggestions.
export const FUNCTION_LIST: { name: string; signature: string }[] = [...FUNCTIONS.keys()].map((name) => ({
  name,
  signature: SIGNATURES[name] ?? `${name}(...)`,
}));

// Shared by every table reached while evaluating one formula, so a cycle through several
// tables is still caught.
type Shared = { sessions: Map<string, Session>; visiting: Set<string>; builtAt: Date };
type Session = {
  cellValue: (pos: CellPos) => Value;
  localRange: (node: Node & { t: "range" }) => Value[] | FormulaErr;
};

function createSession(data: TableData, selfId: string, env: TableEnv | undefined, shared: Shared) {
  const { cells, cols, rows } = data;
  const cache = new Map<string, Value>();
  const { visiting } = shared;
  const self: Session = { cellValue, localRange };
  if (selfId) shared.sessions.set(selfId, self);

  // The table a reference points at: this one without a prefix, otherwise looked up by id
  // (deleted: #REF!) or by name (unknown: #NAME?).
  function tableFor(tok: TableTok | undefined): Session | FormulaErr {
    if (!tok) return self;
    let id: string;
    if ("id" in tok) {
      id = tok.id;
    } else {
      const hit = env?.byName(tok.name);
      if (!hit) return err("#NAME?");
      id = hit.id;
    }
    const known = shared.sessions.get(id);
    if (known) return known;
    const other = env?.byId(id);
    return other ? createSession(other, id, env, shared).session : err("#REF!");
  }

  function inGrid(p: CellPos) {
    return p.col >= 0 && p.row >= 0 && p.col < cols && p.row < rows;
  }

  function cellValue(pos: CellPos): Value {
    if (!inGrid(pos)) return err("#REF!");
    const key = cellKey(pos.col, pos.row);
    const text = cells[key] ?? "";
    if (text.startsWith("=")) return formulaValue(key, text);
    if (text === "") return null;
    const upper = text.trim().toUpperCase();
    if (upper === "TRUE" || upper === "FALSE") return upper === "TRUE";
    return numericText(text) ?? text;
  }

  function formulaValue(key: string, text: string): Value {
    if (cache.has(key)) return cache.get(key)!;
    const visitKey = `${selfId}|${key}`;
    if (visiting.has(visitKey)) return err("#CYCLE!");
    visiting.add(visitKey);
    let value: Value;
    try {
      value = evaluate(parse(tokenize(text.slice(1))));
    } catch (e) {
      if (!(e instanceof FormulaError)) throw e;
      value = err(e.code);
    } finally {
      visiting.delete(visitKey);
    }
    cache.set(key, value);
    return value;
  }

  function range(node: Node & { t: "range" }): Value[] | FormulaErr {
    const session = tableFor(node.table);
    return isErr(session) ? session : session.localRange(node);
  }

  function localRange(node: Node & { t: "range" }): Value[] | FormulaErr {
    if (!inGrid(node.a) || !inGrid(node.b)) return err("#REF!");
    const out: Value[] = [];
    for (let r = Math.min(node.a.row, node.b.row); r <= Math.max(node.a.row, node.b.row); r++) {
      for (let c = Math.min(node.a.col, node.b.col); c <= Math.max(node.a.col, node.b.col); c++) {
        out.push(cellValue({ col: c, row: r }));
      }
    }
    return out;
  }

  const ctx: FormulaContext = { value: evaluate, range, now: (withTime) => localSerial(shared.builtAt, withTime) };

  function evaluate(node: Node): Value {
    switch (node.t) {
      case "num":
      case "str":
      case "bool":
        return node.v;
      case "err":
        return err(node.code);
      case "ref": {
        const session = tableFor(node.table);
        return isErr(session) ? session : session.cellValue(node);
      }
      case "range":
        return err("#VALUE!");
      case "neg": {
        const n = toNum(evaluate(node.x));
        return isErr(n) ? n : -n;
      }
      case "pct": {
        const n = toNum(evaluate(node.x));
        return isErr(n) ? n : n / 100;
      }
      case "bin": {
        const l = evaluate(node.l);
        if (isErr(l)) return l;
        const r = evaluate(node.r);
        if (isErr(r)) return r;
        if (node.op === "&") return toText(l) + toText(r);
        if (COMPARISONS.includes(node.op)) {
          const c = compare(l, r);
          switch (node.op) {
            case "=":
              return c === 0;
            case "<>":
              return c !== 0;
            case "<":
              return c < 0;
            case ">":
              return c > 0;
            case "<=":
              return c <= 0;
            default:
              return c >= 0;
          }
        }
        const a = toNum(l);
        if (isErr(a)) return a;
        const b = toNum(r);
        if (isErr(b)) return b;
        if (node.op === "+") return a + b;
        if (node.op === "-") return a - b;
        if (node.op === "*") return a * b;
        return b === 0 ? err("#DIV/0!") : a / b;
      }
      case "call": {
        const fn = FUNCTIONS.get(node.name);
        return fn ? fn(node.args, ctx) : err("#NAME?");
      }
    }
  }

  const display = (key: string): string => {
    const text = cells[key] ?? "";
    if (!text.startsWith("=")) return text;
    return displayValue(formulaValue(key, text));
  };

  // Evaluates a formula that isn't stored in a cell; errors count as false.
  const truthy = (text: string): boolean => {
    if (!text.startsWith("=")) return false;
    try {
      const v = evaluate(parse(tokenize(text.slice(1))));
      return v === true || (typeof v === "number" && v !== 0);
    } catch (e) {
      if (!(e instanceof FormulaError)) throw e;
      return false;
    }
  };

  return { session: self, display: Object.assign(display, { truthy }) };
}

// Returns a function that displays a cell: formulas evaluated, other text as typed. `env`
// resolves references to other tables; `selfId` is this table's own id.
// Results are cached per call, so build one per render.
export function createCellDisplay(cells: CellMap, cols: number, rows: number, env?: TableEnv, selfId = "") {
  // One clock reading per build keeps TODAY and NOW consistent within a render.
  const shared: Shared = { sessions: new Map(), visiting: new Set(), builtAt: new Date() };
  return createSession({ cells, cols, rows }, selfId, env, shared).display;
}

export function tableIdsIn(text: string): string[] {
  if (!text.startsWith("=") || !text.includes("[[tbl:")) return [];
  const ids = new Set<string>();
  for (const tok of tokenize(text.slice(1), true)) {
    if (tok.t === "ref" && tok.table && "id" in tok.table) ids.add(tok.table.id);
  }
  return [...ids];
}

// Replaces each table prefix (including its `!`) with `map`'s result; null turns the prefix and
// its reference into #REF!.
export function mapTablePrefixes(text: string, map: (table: TableTok, raw: string) => string | null): string {
  if (!text.startsWith("=") || !text.includes("!")) return text;
  let out = "=";
  let last = 1;
  for (const tok of tokenize(text.slice(1), true)) {
    if (tok.t !== "ref" || !tok.table || tok.ps === undefined) continue;
    const next = map(tok.table, text.slice(tok.ps + 1, tok.s + 1));
    out += text.slice(last, tok.ps + 1) + (next ?? "#REF!");
    last = next === null ? tok.e + 1 : tok.s + 1;
  }
  return out + text.slice(last);
}

// Rewrites cell references in a stored formula. `map` returns the new position, or
// null when the referenced cell no longer exists (the reference becomes #REF!).
// `$` markers are kept; `map` also sees which parts are pinned.
export type RefPos = CellPos & { colAbs: boolean; rowAbs: boolean; inRange: boolean; table?: TableTok };

export function rewriteFormulaRefs(text: string, map: (pos: RefPos) => CellPos | null): string {
  if (!text.startsWith("=")) return text;
  let out = "=";
  let last = 1;
  const tokens = tokenize(text.slice(1), true);
  const isColon = (t: Token | undefined) => t?.t === "op" && t.v === ":";
  for (const [i, tok] of tokens.entries()) {
    if (tok.t !== "ref") continue;
    const inRange =
      (isColon(tokens[i + 1]) && tokens[i + 2]?.t === "ref") || (isColon(tokens[i - 1]) && tokens[i - 2]?.t === "ref");
    // The end of `Name!A1:B2` has no prefix of its own.
    const before = tokens[i - 2];
    const table = tok.table ?? (isColon(tokens[i - 1]) && before?.t === "ref" ? before.table : undefined);
    const moved = map({ ...tok, inRange, table });
    const label = moved ? `${tok.colAbs ? "$" : ""}${columnLabel(moved.col)}${tok.rowAbs ? "$" : ""}${moved.row + 1}` : "#REF!";
    // A removed reference takes its table prefix with it.
    const start = !moved && tok.ps !== undefined ? tok.ps : tok.s;
    out += text.slice(last, start + 1) + label;
    last = tok.e + 1;
  }
  return out + text.slice(last);
}

// Moves the unpinned parts of every reference, like copying a formula to another cell.
// A reference pushed off the grid becomes #REF!.
export function shiftFormula(text: string, dRows: number, dCols: number): string {
  if (dRows === 0 && dCols === 0) return text;
  return rewriteFormulaRefs(text, (p) => {
    const col = p.colAbs ? p.col : p.col + dCols;
    const row = p.rowAbs ? p.row : p.row + dRows;
    return col < 0 || row < 0 ? null : { col, row };
  });
}

const REF_CYCLE = [
  [false, false],
  [true, true],
  [false, true],
  [true, false],
] as const;

// F4: advances the reference at the caret through A1, $A$1, A$1, $A1. Null when the caret
// isn't on a reference of a formula.
export function cycleRefAt(text: string, caret: number): { text: string; caret: number } | null {
  if (!text.startsWith("=")) return null;
  const tok = tokenize(text.slice(1), true).find((t) => t.t === "ref" && caret >= t.s + 1 && caret <= t.e + 1);
  if (!tok || tok.t !== "ref") return null;
  const at = REF_CYCLE.findIndex(([c, r]) => c === tok.colAbs && r === tok.rowAbs);
  const [colAbs, rowAbs] = REF_CYCLE[(at + 1) % REF_CYCLE.length];
  const label = `${colAbs ? "$" : ""}${columnLabel(tok.col)}${rowAbs ? "$" : ""}${tok.row + 1}`;
  return { text: text.slice(0, tok.s + 1) + label + text.slice(tok.e + 1), caret: tok.s + 1 + label.length };
}
