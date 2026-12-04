// Run with: node scripts/test-formula.mjs
import assert from "node:assert/strict";
import { createCellDisplay, rewriteFormulaRefs } from "../lib/tables/formula.ts";
import { deleteLines, insertLines, moveLines, toTsv } from "../lib/tables/grid.ts";
import { decimalsPatch, formatCellValue } from "../lib/tables/format.ts";
import { applyBorders, patchStyles, presetColors, presetFor, tableStyleFor } from "../lib/tables/styles.ts";
import {
  addMerge,
  deleteMerges,
  expandToMerges,
  hasHiddenContent,
  insertMerges,
  mergeAt,
  mergeTarget,
  moveMerges,
  removeMergesIn,
} from "../lib/tables/merges.ts";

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

const styled = patchStyles({}, [{ c0: 0, c1: 1, r0: 0, r1: 1 }], { bold: true });
assert.deepEqual(Object.keys(styled).sort(), ["A1", "A2", "B1", "B2"]);
assert.deepEqual(patchStyles(styled, [{ c0: 0, c1: 0, r0: 0, r1: 0 }], { bold: undefined }).A1, undefined);
const grid = { colWidths: [100, 100], rowHeights: [28, 28], cells: {}, styles: styled };
assert.deepEqual(Object.keys(insertLines(grid, "row", 0, 1).styles).sort(), ["A2", "A3", "B2", "B3"]);
assert.deepEqual(Object.keys(deleteLines(grid, "row", 0, 0).styles).sort(), ["A1", "B1"]);

const fmt = (v, style) => formatCellValue(v, style);
assert.equal(fmt("1234.5", { numFmt: "number" }), "1,234.50");
assert.equal(fmt("1234.5", { numFmt: "currency" }), "$1,234.50");
assert.equal(fmt("1234.5", { numFmt: "percent" }), "123450%");
assert.equal(fmt("0.125", { numFmt: "percent", decimals: 1 }), "12.5%");
assert.equal(fmt("-1234.5", { numFmt: "currency", decimals: 0 }), "-$1,235");
assert.equal(fmt("2469", { numFmt: "number", decimals: 0 }), "2,469");
assert.equal(fmt("abc", { numFmt: "number" }), "abc");
assert.equal(fmt("", { numFmt: "currency" }), "");
assert.equal(fmt("12", undefined), "12");
assert.equal(fmt("2026-12-02", { numFmt: "date-long" }), "Dec 2, 2026");
assert.equal(fmt("2026-12-02", { numFmt: "date-mdy" }), "12/02/2026");
assert.equal(fmt("2026-12-02", { numFmt: "date-dmy" }), "02/12/2026");
assert.equal(fmt("2026-12-02", { numFmt: "date-iso" }), "2026-12-02");
assert.equal(fmt("2026-13-02", { numFmt: "date-iso" }), "2026-13-02");
assert.equal(fmt("46358", { numFmt: "date-iso" }), "2026-12-02");
assert.equal(fmt("1", { numFmt: "date-iso" }), "1899-12-31");
assert.deepEqual(decimalsPatch(undefined, "1.5", 1), { numFmt: "number", decimals: 2 });
assert.deepEqual(decimalsPatch({ numFmt: "percent" }, "0.5", 1), { numFmt: "percent", decimals: 1 });
assert.deepEqual(decimalsPatch({ numFmt: "number", decimals: 0 }, "1", -1), { numFmt: "number", decimals: 0 });
assert.equal(decimalsPatch(undefined, "text", 1), null);

const range = { c0: 1, c1: 2, r0: 1, r1: 2 };
const outside = applyBorders({}, [range], "outside", 5, 5);
assert.equal(outside.B2.border.top, "thin");
assert.equal(outside.B2.border.left, "thin");
assert.equal(outside.B2.border.right, undefined);
assert.equal(outside.B1.border.bottom, "thin");
assert.equal(outside.D2.border.left, "thin");
assert.equal(outside.C3.border.bottom, "thin");
assert.equal(outside.A1, undefined);
const thick = applyBorders({}, [range], "thick-outside", 5, 5);
assert.equal(thick.C2.border.right, "thick");
assert.equal(applyBorders({}, [range], "all", 5, 5).B2.border.right, "thin");
assert.deepEqual(applyBorders(outside, [{ c0: 0, c1: 4, r0: 0, r1: 4 }], "none", 5, 5), {});
assert.equal(Object.keys(applyBorders({}, [{ c0: 0, c1: 0, r0: 0, r1: 0 }], "outside", 1, 1)).length, 1);

const m = (c0, r0, c1, r1) => ({ c0, r0, c1, r1 });
const title = [m(0, 0, 2, 0)];
assert.deepEqual(mergeAt(title, 1, 0), title[0]);
assert.equal(mergeAt(title, 3, 0), undefined);
assert.equal(mergeAt(title, 1, 1), undefined);
assert.deepEqual(addMerge([], m(0, 0, 2, 0)), title);
assert.deepEqual(addMerge([], m(1, 1, 1, 1)), []);
assert.deepEqual(addMerge(title, m(1, 0, 3, 1)), [m(1, 0, 3, 1)]);
assert.deepEqual(expandToMerges(title, m(2, 0, 3, 0)), m(0, 0, 3, 0));
assert.deepEqual(expandToMerges([m(0, 0, 1, 1), m(1, 1, 2, 2)], m(0, 0, 0, 0)), m(0, 0, 2, 2));
assert.equal(mergeTarget(title, m(1, 0, 1, 0)), null);
assert.deepEqual(mergeTarget(title, m(2, 0, 3, 0)), m(0, 0, 3, 0));
assert.deepEqual(mergeTarget([], m(0, 0, 1, 0)), m(0, 0, 1, 0));
assert.deepEqual(removeMergesIn(title, [m(2, 0, 2, 0)]), []);
assert.deepEqual(removeMergesIn(title, [m(0, 1, 2, 1)]), title);
assert.equal(hasHiddenContent({ A1: "x" }, m(0, 0, 2, 0), (c, r) => `${"ABC"[c]}${r + 1}`), false);
assert.equal(hasHiddenContent({ A1: "x", C1: "y" }, m(0, 0, 2, 0), (c, r) => `${"ABC"[c]}${r + 1}`), true);

// Column insert between A and B widens A1:C1; at or before its first column it shifts it.
assert.deepEqual(insertMerges(title, "col", 1, 1), [m(0, 0, 3, 0)]);
assert.deepEqual(insertMerges(title, "col", 0, 1), [m(1, 0, 3, 0)]);
assert.deepEqual(insertMerges(title, "col", 3, 1), title);
assert.deepEqual(insertMerges(title, "row", 0, 2), [m(0, 2, 2, 2)]);
// Deleting row 1 removes it; deleting a column inside shrinks; the first column removes it.
assert.deepEqual(deleteMerges(title, "row", 0, 0), []);
assert.deepEqual(deleteMerges(title, "row", 1, 1), title);
assert.deepEqual(deleteMerges(title, "col", 1, 1), [m(0, 0, 1, 0)]);
assert.deepEqual(deleteMerges(title, "col", 0, 0), []);
assert.deepEqual(deleteMerges(title, "col", 1, 2), []);
assert.deepEqual(deleteMerges([m(2, 0, 4, 1)], "col", 0, 0), [m(1, 0, 3, 1)]);
assert.deepEqual(deleteMerges([m(0, 0, 3, 0)], "col", 2, 5), [m(0, 0, 1, 0)]);
// Moving lines keeps a merge only if its lines stay together in order.
const swap01 = (i) => [1, 0, 2, 3][i];
assert.deepEqual(moveMerges(title, "col", swap01), []);
assert.deepEqual(moveMerges(title, "row", swap01), [m(0, 1, 2, 1)]);
assert.deepEqual(moveMerges([m(2, 0, 3, 0)], "col", swap01), [m(2, 0, 3, 0)]);
assert.deepEqual(moveMerges(title, "col", (i) => i + 1), [m(1, 0, 3, 0)]);

const mergeGrid = { colWidths: [50, 50, 50], rowHeights: [20, 20], cells: { A1: "Title" }, styles: {}, merges: title };
assert.deepEqual(insertLines(mergeGrid, "col", 1, 1).merges, [m(0, 0, 3, 0)]);
assert.deepEqual(deleteLines(mergeGrid, "row", 0, 0).merges, []);
assert.deepEqual(moveLines(mergeGrid, "row", 0, 0, 1).merges, [m(0, 1, 2, 1)]);
assert.equal(insertLines({ ...mergeGrid, merges: undefined }, "col", 1, 1).merges, undefined);
assert.equal(toTsv({ A1: "Title", B1: "hidden" }, [0], [0, 1, 2], title), "Title		");
assert.equal(toTsv({ A1: "Title" }, [0], [0, 1, 2]), "Title		");

// Table styles: header on row 1, stripes alternate from row 2, presets fall back to the first.
assert.deepEqual(tableStyleFor({}, 0), {});
assert.deepEqual(tableStyleFor({ headerRow: true }, 1), {});
assert.equal(tableStyleFor({ headerRow: true }, 0).bold, true);
assert.equal(tableStyleFor({ headerRow: true }, 0).fill, presetColors(undefined).header);
const striped = { striped: true, stylePreset: "note-3" };
assert.equal(tableStyleFor(striped, 1).fill, presetColors("note-3").stripeA);
assert.equal(tableStyleFor(striped, 2).fill, presetColors("note-3").stripeB);
assert.equal(tableStyleFor(striped, 3).fill, tableStyleFor(striped, 1).fill);
assert.notEqual(tableStyleFor(striped, 1).fill, tableStyleFor(striped, 2).fill);
assert.equal(tableStyleFor({ ...striped, headerRow: true }, 0).bold, true);
assert.equal(tableStyleFor({ ...striped, headerRow: true }, 1).fill, presetColors("note-3").stripeA);
assert.equal(presetFor("nope").id, "note-1");
assert.notEqual(presetColors("note-1").header, presetColors("note-2").header);

console.log("formula tests passed");
