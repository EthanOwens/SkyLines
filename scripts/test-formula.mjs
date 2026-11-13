// Run with: node scripts/test-formula.mjs
import assert from "node:assert/strict";
import { createCellDisplay, rewriteFormulaRefs } from "../lib/tables/formula.ts";

function show(cells, key = "Z", cols = 5, rows = 6) {
  return createCellDisplay(cells, cols, rows)(key);
}
const f = (formula, extra = {}) => show({ ...extra, A1: formula }, "A1");
const col = { B1: "1", B2: "2", B3: "3" };

assert.equal(f("=1+2*3"), "7");
assert.equal(f("=(1+2)*3"), "9");
assert.equal(f("=-2+5"), "3");
assert.equal(f("=SUM(B1:B3)", col), "6");
assert.equal(f("=AVERAGE(B1:B3)", col), "2");
assert.equal(f("=MIN(B1:B3)", col), "1");
assert.equal(f("=MAX(B1:B3)", col), "3");
assert.equal(f("=COUNT(B1:B3)", { ...col, B2: "x" }), "2");
assert.equal(f("=SUM(B1:B3, 4)", col), "10");
assert.equal(f("=B1+C1", { B1: "5" }), "5");
assert.equal(f("=B1+B2", { B1: "5", B2: "text" }), "5");
assert.equal(f("=0.1+0.2"), "0.3");
assert.equal(f("=B1/0", { B1: "1" }), "#DIV/0!");
assert.equal(f("=A1"), "#CYCLE!");
assert.equal(show({ A1: "=B1", B1: "=A1", C1: "=A1" }, "C1"), "#CYCLE!");
assert.equal(f("=A99"), "#REF!");
assert.equal(f("=SUM(A1:A99)"), "#REF!");
assert.equal(f("=1+"), "#ERROR!");
assert.equal(f("=FOO(1)"), "#ERROR!");
assert.equal(f("=(1"), "#ERROR!");
assert.equal(f("=#REF!+1"), "#REF!");
assert.equal(f("hello"), "hello");
assert.equal(show({ A1: "=B1+1", B1: "=SUM(C1:C2)", C1: "2", C2: "3" }, "A1"), "6");

const shiftRow = (p) => ({ col: p.col, row: p.row + 1 });
assert.equal(rewriteFormulaRefs("=A1+SUM(B1:B3)", shiftRow), "=A2+SUM(B2:B4)");
assert.equal(rewriteFormulaRefs("=A1", () => null), "=#REF!");
assert.equal(rewriteFormulaRefs("1+A1", shiftRow), "1+A1");

console.log("formula tests passed");
