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

type ErrorCode = "#ERROR!" | "#REF!" | "#DIV/0!" | "#CYCLE!";

class FormulaError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
  }
}

type Token =
  | { t: "num"; v: number }
  | { t: "ref"; col: number; row: number }
  | { t: "name"; v: string }
  | { t: "err" }
  | { t: "op"; v: string };

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
    } else if (/[0-9.]/.test(ch)) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
      if (!m) throw new FormulaError("#ERROR!");
      tokens.push({ t: "num", v: Number(m[0]) });
      i += m[0].length;
    } else if (/[A-Za-z]/.test(ch)) {
      const m = /^[A-Za-z]+[0-9]*/.exec(src.slice(i));
      const word = m![0].toUpperCase();
      i += word.length;
      const cell = /^([A-Z]+)(\d+)$/.exec(word);
      if (cell && src[i] !== "(") {
        const pos = parseCellKey(word);
        if (!pos || pos.row < 0) throw new FormulaError("#REF!");
        tokens.push({ t: "ref", ...pos });
      } else {
        tokens.push({ t: "name", v: word });
      }
    } else if (src.startsWith("#REF!", i)) {
      tokens.push({ t: "err" });
      i += 5;
    } else if ("+-*/(),:".includes(ch)) {
      tokens.push({ t: "op", v: ch });
      i++;
    } else {
      throw new FormulaError("#ERROR!");
    }
  }
  return tokens;
}

type Node =
  | { t: "num"; v: number }
  | { t: "ref"; col: number; row: number }
  | { t: "range"; a: CellPos; b: CellPos }
  | { t: "err" }
  | { t: "neg"; x: Node }
  | { t: "bin"; op: string; l: Node; r: Node }
  | { t: "call"; name: string; args: Node[] };

function parse(tokens: Token[]): Node {
  let i = 0;
  const isOp = (v: string) => {
    const tok = tokens[i];
    return tok?.t === "op" && tok.v === v;
  };
  const fail = (): never => {
    throw new FormulaError("#ERROR!");
  };

  function expr(): Node {
    let left = term();
    while (isOp("+") || isOp("-")) {
      const op = (tokens[i++] as { v: string }).v;
      left = { t: "bin", op, l: left, r: term() };
    }
    return left;
  }
  function term(): Node {
    let left = unary();
    while (isOp("*") || isOp("/")) {
      const op = (tokens[i++] as { v: string }).v;
      left = { t: "bin", op, l: left, r: unary() };
    }
    return left;
  }
  function unary(): Node {
    if (isOp("-")) {
      i++;
      return { t: "neg", x: unary() };
    }
    if (isOp("+")) {
      i++;
      return unary();
    }
    return primary();
  }
  function primary(): Node {
    const tok = tokens[i++];
    if (!tok) return fail();
    if (tok.t === "num") return { t: "num", v: tok.v };
    if (tok.t === "err") return { t: "err" };
    if (tok.t === "ref") {
      if (isOp(":")) {
        i++;
        const end = tokens[i++];
        if (!end || end.t !== "ref") return fail();
        return { t: "range", a: tok, b: end };
      }
      return { t: "ref", col: tok.col, row: tok.row };
    }
    if (tok.t === "name") {
      if (!isOp("(")) return fail();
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

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "#ERROR!";
  return String(parseFloat(n.toFixed(10)));
}

// Returns a function that displays a cell: formulas evaluated, other text as typed.
// Results are cached per call, so build one per render.
export function createCellDisplay(cells: CellMap, cols: number, rows: number) {
  const cache = new Map<string, number | FormulaError>();
  const visiting = new Set<string>();

  function inGrid(p: CellPos) {
    return p.col >= 0 && p.row >= 0 && p.col < cols && p.row < rows;
  }

  // null means a blank or text cell, which ranges skip and arithmetic reads as 0.
  function cellNumber(pos: CellPos): number | null {
    if (!inGrid(pos)) throw new FormulaError("#REF!");
    const key = cellKey(pos.col, pos.row);
    const text = cells[key] ?? "";
    if (!text.startsWith("=")) return numericText(text);
    const cached = cache.get(key);
    if (cached instanceof FormulaError) throw cached;
    if (cached !== undefined) return cached;
    if (visiting.has(key)) throw new FormulaError("#CYCLE!");
    visiting.add(key);
    try {
      const value = evaluate(parse(tokenize(text.slice(1))));
      cache.set(key, value);
      return value;
    } catch (e) {
      if (!(e instanceof FormulaError)) throw e;
      cache.set(key, e);
      throw e;
    } finally {
      visiting.delete(key);
    }
  }

  function scalar(node: Node): number {
    if (node.t === "range") throw new FormulaError("#ERROR!");
    return evaluate(node);
  }

  function collect(node: Node, out: number[]) {
    if (node.t === "range") {
      if (!inGrid(node.a) || !inGrid(node.b)) throw new FormulaError("#REF!");
      for (let r = Math.min(node.a.row, node.b.row); r <= Math.max(node.a.row, node.b.row); r++) {
        for (let c = Math.min(node.a.col, node.b.col); c <= Math.max(node.a.col, node.b.col); c++) {
          const v = cellNumber({ col: c, row: r });
          if (v !== null) out.push(v);
        }
      }
    } else {
      out.push(evaluate(node));
    }
  }

  function evaluate(node: Node): number {
    switch (node.t) {
      case "num":
        return node.v;
      case "err":
        throw new FormulaError("#REF!");
      case "ref":
        return cellNumber(node) ?? 0;
      case "range":
        throw new FormulaError("#ERROR!");
      case "neg":
        return -scalar(node.x);
      case "bin": {
        const l = scalar(node.l);
        const r = scalar(node.r);
        if (node.op === "+") return l + r;
        if (node.op === "-") return l - r;
        if (node.op === "*") return l * r;
        if (r === 0) throw new FormulaError("#DIV/0!");
        return l / r;
      }
      case "call": {
        const values: number[] = [];
        for (const arg of node.args) collect(arg, values);
        switch (node.name) {
          case "SUM":
            return values.reduce((a, b) => a + b, 0);
          case "AVERAGE":
            if (values.length === 0) throw new FormulaError("#DIV/0!");
            return values.reduce((a, b) => a + b, 0) / values.length;
          case "MIN":
            return values.length ? Math.min(...values) : 0;
          case "MAX":
            return values.length ? Math.max(...values) : 0;
          case "COUNT":
            return values.length;
          default:
            throw new FormulaError("#ERROR!");
        }
      }
    }
  }

  return (key: string): string => {
    const text = cells[key] ?? "";
    if (!text.startsWith("=")) return text;
    const pos = parseCellKey(key);
    if (!pos) return "#ERROR!";
    try {
      return formatNumber(cellNumber(pos) ?? 0);
    } catch (e) {
      if (e instanceof FormulaError) return e.code;
      throw e;
    }
  };
}

// Rewrites cell references in a stored formula. `map` returns the new position, or
// null when the referenced cell no longer exists (the reference becomes #REF!).
export function rewriteFormulaRefs(text: string, map: (pos: CellPos) => CellPos | null): string {
  if (!text.startsWith("=")) return text;
  return text.replace(/(?<![A-Za-z0-9_#])([A-Za-z]+)(\d+)(?![A-Za-z0-9_(])/g, (match) => {
    const pos = parseCellKey(match.toUpperCase());
    if (!pos || pos.row < 0) return match;
    const moved = map(pos);
    return moved ? cellKey(moved.col, moved.row) : "#REF!";
  });
}
