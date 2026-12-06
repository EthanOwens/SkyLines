// Run with: node scripts/test-formula.mjs
import assert from "node:assert/strict";
import { cellKey, FUNCTION_LIST, createCellDisplay, cycleRefAt, mapTablePrefixes, rewriteFormulaRefs, shiftFormula, tableIdsIn, usesVolatileFunctions } from "../lib/tables/formula.ts";
import {
  applySuggestion,
  canPointAt,
  insertRef,
  refLabel,
  suggestFunctions,
  summarizeSelection,
} from "../lib/tables/formulaEdit.ts";
import { deleteLines, getCellDisplay, insertLines, moveLines, rewriteExternalRefs, toTsv } from "../lib/tables/grid.ts";
import {
  defaultTableName,
  freshenTableIdentities,
  isNameTaken,
  legacyTableId,
  linkTableEnv,
  referencedTableIds,
  retargetTableRefs,
  serializeTableName,
  toDisplayFormula,
  toStoredFormula,
} from "../lib/tables/tableRefs.ts";
import { csvFileName, detectDelimiter, parseCsv, toCsv } from "../lib/tables/csv.ts";
import { extendLine, fillRange } from "../lib/tables/fill.ts";
import { compareValues, sortRowsBy, sortedRows } from "../lib/tables/sort.ts";
import {
  buildFilter,
  cleanFilters,
  deleteFilterCols,
  distinctValues,
  filteredRows,
  insertFilterCols,
  matchesFilter,
  moveFilterCols,
  withColumnFilter,
} from "../lib/tables/filter.ts";
import { deleteHidden, hiddenRuns, insertHidden, moveHidden, setHidden } from "../lib/tables/hidden.ts";
import { cellLinkTarget, normalizeCellLink, normalizeComment } from "../lib/tables/link.ts";
import {
  applyCellType,
  cellDisplay,
  cleanColumnTypes,
  deleteColumnTypes,
  insertColumnTypes,
  isChecked,
  moveColumnTypes,
  resolveCellType,
  toggledCheckbox,
} from "../lib/tables/cellType.ts";
import {
  addOption,
  cellListId,
  cleanLists,
  dropListReferences,
  makeList,
  moveOption,
  optionFor,
  recolorOption,
  removeOption,
  renameInCells,
  renameOption,
} from "../lib/tables/lists.ts";
import { decimalsPatch, formatCellValue } from "../lib/tables/format.ts";
import { applyBorders, patchStyles, presetColors, presetFor, tableStyleFor } from "../lib/tables/styles.ts";
import {
  buildCopyHtml,
  cssColorToHex,
  parseClassRules,
  parseDeclarations,
  pasteOffset,
  sanitizeStyle,
  styleFromDeclarations,
} from "../lib/tables/clipboard.ts";
import {
  cleanRules,
  conditionalStyle,
  deleteRuleLines,
  insertRuleLines,
  moveRuleLines,
  parseRangeText,
  parseRules,
  ruleMatches,
} from "../lib/tables/conditional.ts";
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
assert.equal(f("=B1+B2", { B1: "5", B2: "text" }), "#VALUE!");
assert.equal(f("=0.1+0.2"), "0.3");
assert.equal(f("=B1/0", { B1: "1" }), "#DIV/0!");
assert.equal(f("=A1"), "#CYCLE!");
assert.equal(show({ A1: "=B1", B1: "=A1", C1: "=A1" }, "C1"), "#CYCLE!");
assert.equal(f("=A99"), "#REF!");
assert.equal(f("=SUM(A1:A99)"), "#REF!");
assert.equal(f("=1+"), "#ERROR!");
assert.equal(f("=FOO(1)"), "#NAME?");
assert.equal(f("=(1"), "#ERROR!");
assert.equal(f("=#REF!+1"), "#REF!");
assert.equal(f("hello"), "hello");
assert.equal(show({ A1: "=B1+1", B1: "=SUM(C1:C2)", C1: "2", C2: "3" }, "A1"), "6");

// More functions.
const nums = { A1: "1", A2: "2", A3: "3", A4: "4", A5: "5" };
const lookup = { D1: "a", E1: "x", D2: "b", E2: "y", D3: "c", E3: "z" };
const big = (formula, extra) => show({ ...extra, G1: formula }, "G1", 8, 8);
assert.equal(big('=SUMIF(A1:A5,">2")', nums), "12");
assert.equal(big('=COUNTIF(A1:A5,"<>3")', nums), "4");
assert.equal(big('=AVERAGEIF(A1:A5,">=4")', nums), "4.5");
assert.equal(big("=COUNTIF(A1:A5,2)", nums), "1");
assert.equal(big('=COUNTIF(A1:A5,"=2")', nums), "1");
assert.equal(big('=AVERAGEIF(A1:A5,">9")', nums), "#DIV/0!");
const names = { B1: "apple", B2: "Apricot", B3: "banana", B4: "a?c", C1: "1", C2: "2", C3: "4", C4: "8" };
assert.equal(big('=COUNTIF(B1:B4,"ap*")', names), "2");
assert.equal(big('=COUNTIF(B1:B4,"APPLE")', names), "1");
assert.equal(big('=COUNTIF(B1:B4,"b?nana")', names), "1");
assert.equal(big('=COUNTIF(B1:B4,"a~?c")', names), "1");
assert.equal(big('=COUNTIF(B1:B4,"<>apple")', names), "3");
assert.equal(big('=SUMIF(B1:B4,"ap*",C1:C4)', names), "3");
assert.equal(big('=SUMIF(B1:B2,"ap*",C3:C4)', names), "12");
assert.equal(big('=SUMIF(A1:A5,">2",A1:A5)', nums), "12");
assert.equal(big("=ROUND(2.345,2)"), "2.35");
assert.equal(big("=ROUND(-2.5)"), "-3");
assert.equal(big("=ROUND(1234,-2)"), "1200");
assert.equal(big("=ABS(-3)"), "3");
assert.equal(big("=abs(-3)"), "3");
assert.equal(big('=ABS("x")'), "#VALUE!");
assert.equal(big('=VLOOKUP("b",D1:E3,2,FALSE)', lookup), "y");
assert.equal(big('=VLOOKUP("B",D1:E3,2,0)', lookup), "y");
assert.equal(big('=VLOOKUP("q",D1:E3,2,FALSE)', lookup), "#N/A");
assert.equal(big('=VLOOKUP("b",D1:E3,3,FALSE)', lookup), "#REF!");
assert.equal(big("=VLOOKUP(2.5,A1:B5,2)", { ...nums, B1: "a", B2: "b", B3: "c" }), "b");
assert.equal(big("=VLOOKUP(0,A1:B5,2)", { ...nums, B1: "a" }), "#N/A");
assert.equal(big("=VLOOKUP(9,A1:B5,2)", { ...nums, B5: "last" }), "last");
assert.equal(big('=XLOOKUP("b",D1:D3,E1:E3)', lookup), "y");
assert.equal(big('=XLOOKUP("q",D1:D3,E1:E3)', lookup), "#N/A");
assert.equal(big('=XLOOKUP("q",D1:D3,E1:E3,"none")', lookup), "none");
assert.equal(big('=XLOOKUP("b",D1:D3,E1:E2)', lookup), "#VALUE!");
assert.equal(big("=CONCAT(A1:A3)", nums), "123");
assert.equal(big('=CONCAT("a",A1:A2,TRUE)', nums), "a12TRUE");
assert.equal(big('=LEN("abc")'), "3");
assert.equal(big("=LEN(A1:A2)", nums), "#VALUE!");
assert.equal(big('=UPPER("a")'), "A");
assert.equal(big('=lower("ABC")'), "abc");

const localDay = new Date();
const iso = `${localDay.getFullYear()}-${String(localDay.getMonth() + 1).padStart(2, "0")}-${String(localDay.getDate()).padStart(2, "0")}`;
assert.equal(formatCellValue(big("=TODAY()"), { numFmt: "date-iso" }), iso);
assert.equal(formatCellValue(big("=NOW()"), { numFmt: "date-iso" }), iso);
assert.equal(big("=NOW()-TODAY()") < 1, true);
assert.equal(big("=TODAY()-TODAY()"), "0");
assert.equal(big("=TODAY(1)"), "#ERROR!");
assert.equal(usesVolatileFunctions({ A1: "=1+today()" }), true);
assert.equal(usesVolatileFunctions({ A1: "=SUM(B1:B2)", B1: "NOW()" }), false);
// getCellDisplay must not freeze TODAY results.
const volatileCells = { A1: "=TODAY()" };
assert.notEqual(getCellDisplay(volatileCells, 2, 2), getCellDisplay(volatileCells, 2, 2));
const stableCells = { A1: "=1+1" };
assert.equal(getCellDisplay(stableCells, 2, 2), getCellDisplay(stableCells, 2, 2));

const shiftRow = (p) => ({ col: p.col, row: p.row + 1 });
assert.equal(rewriteFormulaRefs("=A1+SUM(B1:B3)", shiftRow), "=A2+SUM(B2:B4)");
assert.equal(rewriteFormulaRefs("=A1", () => null), "=#REF!");
assert.equal(rewriteFormulaRefs("1+A1", shiftRow), "1+A1");
assert.equal(rewriteFormulaRefs('="A1 is "&A1', shiftRow), '="A1 is "&A2');
assert.equal(rewriteFormulaRefs('="say ""A1"""&A1', shiftRow), '="say ""A1"""&A2');
assert.equal(rewriteFormulaRefs("=IF(a1>1,B2,0)", shiftRow), "=IF(A2>1,B3,0)");
assert.equal(rewriteFormulaRefs("=FOO(1)+A0", shiftRow), "=FOO(1)+A0");
assert.equal(rewriteFormulaRefs('=A1&"x', shiftRow), '=A2&"x');

// Fixed references.
assert.equal(rewriteFormulaRefs("=$A$1+A$1+$A1", shiftRow), "=$A$2+A$2+$A2");
assert.equal(rewriteFormulaRefs("=SUM($A$1:B2)", shiftRow), "=SUM($A$2:B3)");
assert.equal(rewriteFormulaRefs("=$A$1", () => null), "=#REF!");
assert.equal(f("=$B$1+B$2+$B3", { B1: "1", B2: "2", B3: "4" }), "7");
assert.equal(f("=SUM($B$1:$B$2)", { B1: "1", B2: "2" }), "3");
assert.equal(f("=$SUM(1)"), "#ERROR!");
assert.equal(shiftFormula("=A1+$A$1", 1, 0), "=A2+$A$1");
assert.equal(shiftFormula("=A1+$A$1", 0, 1), "=B1+$A$1");
assert.equal(shiftFormula("=A$1+$A1", 2, 2), "=C$1+$A3");
assert.equal(shiftFormula("=A1", -1, 0), "=#REF!");
assert.equal(shiftFormula("=$A1", 0, -1), "=$A1");
assert.equal(shiftFormula('="A1"&A1', 1, 0), '="A1"&A2');
assert.equal(shiftFormula("plain", 1, 1), "plain");
assert.deepEqual(cycleRefAt("=A1+B2", 3), { text: "=$A$1+B2", caret: 5 });
assert.equal(cycleRefAt("=$A$1", 2)?.text, "=A$1");
assert.equal(cycleRefAt("=A$1", 2)?.text, "=$A1");
assert.equal(cycleRefAt("=$A1", 4)?.text, "=A1");
assert.equal(cycleRefAt("=A1+5", 4), null);
assert.equal(cycleRefAt("A1", 1), null);

// Types, comparisons and logic.
assert.equal(f('=IF(A2>10,"big","small")', { A2: "15" }), "big");
assert.equal(f('=IF(A2>10,"big","small")', { A2: "5" }), "small");
assert.equal(f("=IF(0,1)"), "FALSE");
assert.equal(f("=IF(1,1/1,1/0)"), "1");
assert.equal(f("=IF(0,1/0,2)"), "2");
assert.equal(f('=IF("x",1,2)'), "#VALUE!");
assert.equal(f("=AND(TRUE,1<2)"), "TRUE");
assert.equal(f("=AND(TRUE,1>2)"), "FALSE");
assert.equal(f("=OR(FALSE,1>2)"), "FALSE");
assert.equal(f("=OR(FALSE,2)"), "TRUE");
assert.equal(f("=AND(B1:B3)", { B1: "1", B2: "x", B3: "TRUE" }), "TRUE");
assert.equal(f('=AND("x")'), "#VALUE!");
assert.equal(f("=AND(B1:B2)"), "#VALUE!");
assert.equal(f("=NOT(TRUE)"), "FALSE");
assert.equal(f("=NOT(0)"), "TRUE");
assert.equal(f('="a"&"b"'), "ab");
assert.equal(f('="n="&1.5&TRUE'), "n=1.5TRUE");
assert.equal(f('="a"&B1'), "a");
assert.equal(f('="say ""hi"""'), 'say "hi"');
assert.equal(f('=IFERROR(1/0,"none")'), "none");
assert.equal(f("=IFERROR(5,0)"), "5");
assert.equal(f("=IFERROR(FOO(1),7)"), "7");
assert.equal(f('=A2="x"', { A2: "X" }), "TRUE");
assert.equal(f('=A2="x"', { A2: "y" }), "FALSE");
assert.equal(f('="abc"<"ABD"'), "TRUE");
assert.equal(f("=B1=0"), "TRUE");
assert.equal(f('=B1=""'), "TRUE");
assert.equal(f("=B1=FALSE"), "TRUE");
assert.equal(f('=1<"a"'), "TRUE");
assert.equal(f('="a"<TRUE'), "TRUE");
assert.equal(f("=1<>2"), "TRUE");
assert.equal(f("=2<=2"), "TRUE");
assert.equal(f("=3>=4"), "FALSE");
assert.equal(f("=1+1=2"), "TRUE");
assert.equal(f('="a"&1+1'), "a2");
assert.equal(f("=50%*10"), "5");
assert.equal(f("=-50%"), "-0.5");
assert.equal(f("=(1+1)%"), "0.02");
assert.equal(f("=FOO(1)"), "#NAME?");
assert.equal(f("=FOO"), "#NAME?");
assert.equal(f('=1+"x"'), "#VALUE!");
assert.equal(f('=1+"3"'), "4");
assert.equal(f('=1+""'), "#VALUE!");
assert.equal(f("=TRUE+TRUE"), "2");
assert.equal(f("=B1+1", { B1: "TRUE" }), "2");
assert.equal(f('="2026-12-09"-"2026-12-02"'), "7");
assert.equal(f("=B1+7", { B1: "2026-12-02" }), "46365");
assert.equal(f("=B1:B2+1"), "#VALUE!");
assert.equal(f("=B1:B2"), "#VALUE!");
assert.equal(f("=B1"), "0");
assert.equal(f("=B1", { B1: "text" }), "text");
assert.equal(f("=B1", { B1: "TRUE" }), "TRUE");
assert.equal(f("=true"), "TRUE");
assert.equal(f('="unterminated'), "#ERROR!");
assert.equal(f("=1 = = 2"), "#ERROR!");
assert.equal(f("=1/0+FOO(1)"), "#DIV/0!");
assert.equal(f("=IF(TRUE)"), "#ERROR!");

// Excel aggregate semantics: ranges skip text, blanks and booleans; direct text is #VALUE!.
assert.equal(f("=SUM(B1:B3)", { B1: "1", B2: "x", B3: "TRUE" }), "1");
assert.equal(f("=SUM(B1,B2)", { B1: "1", B2: "x" }), "1");
assert.equal(f('=SUM(1,"2")'), "3");
assert.equal(f('=SUM(1,"x")'), "#VALUE!");
assert.equal(f("=SUM(TRUE,1)"), "2");
assert.equal(f("=SUM(B1:B2)", { B1: "=1/0", B2: "1" }), "#DIV/0!");
assert.equal(f("=COUNT(B1:B3,1,TRUE)", { B1: "=1/0", B2: "x", B3: "4" }), "3");
assert.equal(f("=AVERAGE(B1:B2)"), "#DIV/0!");
assert.equal(f("=MAX(B1:B2)"), "0");
assert.equal(f("=SUM(B1:B3)", { B1: "$1" }), "0");
assert.equal(show({ A1: "=IFERROR(B1,0)", B1: "=A1" }, "A1"), "0");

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
// Typed results: numbers still get formatted; booleans and strings are left alone.
const shown = (formula, style) => formatCellValue(f(formula), style);
assert.equal(shown("=1000*1.5", { numFmt: "currency" }), "$1,500.00");
assert.equal(shown("=1<2", { numFmt: "currency" }), "TRUE");
assert.equal(shown('="abc"', { numFmt: "number" }), "abc");
assert.equal(shown("=46358", { numFmt: "date-iso" }), "2026-12-02");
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

// Clipboard
{
  const html = buildCopyHtml(
    [[{ raw: "=1+1", display: "2", style: { bold: true, fill: "note-2" } }, { raw: 'a"<b>', display: 'a"<b>' }]],
    { origin: { col: 1, row: 2 }, cut: false },
    (c) => (c === "note-2" ? "#112233" : c),
  );
  assert.ok(html.includes('data-skylines-table="1" data-origin="1,2"'));
  assert.ok(!html.includes("data-cut"));
  assert.ok(html.includes('data-raw="=1+1"'));
  assert.ok(html.includes('font-weight:bold;background-color:#112233'));
  assert.ok(html.includes('data-raw="a&quot;&lt;b&gt;"'));
  assert.ok(html.includes(">2</td>"));
  assert.ok(buildCopyHtml([[{ raw: "x", display: "x" }]], { origin: { col: 0, row: 0 }, cut: true }, (c) => c).includes('data-cut="1"'));
}
assert.deepEqual(pasteOffset({ origin: { col: 1, row: 1 }, cut: false }, { col: 3, row: 4 }), { dRows: 3, dCols: 2 });
assert.deepEqual(pasteOffset({ origin: { col: 1, row: 1 }, cut: true }, { col: 3, row: 4 }), { dRows: 0, dCols: 0 });
assert.deepEqual(pasteOffset(undefined, { col: 3, row: 4 }), { dRows: 0, dCols: 0 });
assert.equal(cssColorToHex("#F00"), "#ff0000");
assert.equal(cssColorToHex("rgb(255, 0, 16)"), "#ff0010");
assert.equal(cssColorToHex("red"), "#ff0000");
assert.equal(cssColorToHex("transparent"), null);
assert.equal(cssColorToHex("windowtext"), null);
assert.deepEqual(
  styleFromDeclarations(parseDeclarations("font-weight:bold;background:#ff0000;color:blue;text-align:center;text-decoration:line-through;font-style:italic")),
  { bold: true, fill: "#ff0000", color: "#0000ff", hAlign: "center", strike: true, italic: true },
);
assert.deepEqual(styleFromDeclarations({ "font-weight": "700", background: "url(x.png) no-repeat" }), { bold: true });
assert.deepEqual(styleFromDeclarations({ "font-weight": "400", "background-color": "transparent" }), {});
assert.deepEqual(parseClassRules("<!-- td {color:red} .xl65 {font-weight:700;background:#ffff00} td.xl66,.xl67 {text-align:right} -->"), {
  xl65: { "font-weight": "700", background: "#ffff00" },
  xl66: { "text-align": "right" },
  xl67: { "text-align": "right" },
});
assert.deepEqual(sanitizeStyle({ bold: true, fill: "note-3", color: "red", hAlign: "up", border: { top: "thin", left: "x" }, evil: 1 }), {
  bold: true,
  fill: "note-3",
  border: { top: "thin" },
});
assert.equal(sanitizeStyle({ bold: false }), undefined);
assert.equal(sanitizeStyle("x"), undefined);

// Conditional formatting.
{
  const cells = { A1: "5", A2: "15", A3: "8", A4: "20", A5: "1", B2: "done", C1: "=A1*10", D1: "Hello World" };
  const display = createCellDisplay(cells, 5, 6);
  const env = { display, truthy: display.truthy };
  const rule = (kind, value, extra = {}) => ({
    id: kind,
    range: { c0: 0, c1: 0, r0: 0, r1: 4 },
    kind,
    value,
    style: { fill: "#ff0000" },
    ...extra,
  });
  const hits = (r) => [0, 1, 2, 3, 4].filter((row) => ruleMatches(r, 0, row, env)).map((row) => row + 1);
  assert.deepEqual(hits(rule("gt", "10")), [2, 4]);
  assert.deepEqual(hits(rule("lt", "8")), [1, 5]);
  assert.deepEqual(hits(rule("between", "5", { value2: "15" })), [1, 2, 3]);
  assert.deepEqual(hits(rule("between", "15", { value2: "5" })), [1, 2, 3]);
  assert.deepEqual(hits(rule("eq", "8")), [3]);
  assert.deepEqual(hits(rule("neq", "8")), [1, 2, 4, 5]);
  assert.equal(ruleMatches(rule("gt", "x"), 0, 1, env), false);
  assert.equal(ruleMatches(rule("gt", "10", { range: { c0: 0, c1: 3, r0: 0, r1: 4 } }), 1, 1, env), false);
  assert.equal(ruleMatches(rule("eq", "DONE", { range: { c0: 1, c1: 1, r0: 1, r1: 1 } }), 1, 1, env), true);
  assert.equal(ruleMatches(rule("contains", "world", { range: { c0: 3, c1: 3, r0: 0, r1: 0 } }), 3, 0, env), true);
  assert.equal(ruleMatches(rule("gt", "40", { range: { c0: 2, c1: 2, r0: 0, r1: 0 } }), 2, 0, env), true);
  assert.equal(ruleMatches(rule("empty"), 0, 5, { ...env, display: () => "" }), false);
  assert.equal(ruleMatches(rule("empty", undefined, { range: { c0: 4, c1: 4, r0: 4, r1: 4 } }), 4, 4, env), true);
  assert.equal(ruleMatches(rule("notEmpty"), 0, 0, env), true);
  // A custom formula is relative to the range's top-left cell.
  const rows = rule("formula", '=$B1="done"', { range: { c0: 0, c1: 2, r0: 0, r1: 4 } });
  assert.equal(ruleMatches(rows, 0, 1, env), true);
  assert.equal(ruleMatches(rows, 2, 1, env), true);
  assert.equal(ruleMatches(rows, 0, 0, env), false);
  assert.equal(ruleMatches(rule("formula", "A1>10", { range: { c0: 0, c1: 0, r0: 0, r1: 4 } }), 0, 3, env), true);
  assert.equal(ruleMatches(rule("formula", "=1"), 0, 0, env), true);
  assert.equal(ruleMatches(rule("formula", "=0"), 0, 0, env), false);
  assert.equal(ruleMatches(rule("formula", "=1/0"), 0, 0, env), false);
  assert.equal(display.truthy("=TRUE"), true);
  // The first matching rule wins.
  const first = rule("gt", "10", { style: { fill: "#00ff00" } });
  const second = rule("gt", "0", { id: "second", style: { fill: "#0000ff", bold: true } });
  assert.deepEqual(conditionalStyle([first, second], 0, 1, env), { fill: "#00ff00" });
  assert.deepEqual(conditionalStyle([second, first], 0, 1, env), { fill: "#0000ff", bold: true });
  assert.deepEqual(conditionalStyle([first, second], 0, 4, env), { fill: "#0000ff", bold: true });
  assert.equal(conditionalStyle([first], 0, 0, env), undefined);
  assert.equal(conditionalStyle([], 0, 0, env), undefined);

  // Stored rules are sanitized.
  assert.equal(parseRules([{ id: "x" }, null, 3, { ...rule("gt", "1"), kind: "nope" }]).length, 0);
  assert.deepEqual(parseRules([{ ...rule("gt", "1"), style: { fill: "javascript:x", color: "note-2", bold: true } }])[0].style, {
    color: "note-2",
    bold: true,
  });
  assert.deepEqual(parseRangeText("b2:a1", 4, 5), { c0: 0, c1: 1, r0: 0, r1: 1 });
  assert.deepEqual(parseRangeText("$C$3", 4, 5), { c0: 2, c1: 2, r0: 2, r1: 2 });
  assert.equal(parseRangeText("E1", 4, 5), null);
  assert.equal(parseRangeText("A6", 4, 5), null);
  assert.equal(parseRangeText("nonsense", 4, 5), null);

  // An edited rule round-trips through parse and clean without undefined values.
  const hasUndefined = (v) =>
    v === undefined || (v !== null && typeof v === "object" && Object.values(v).some(hasUndefined));
  const edited = parseRules([rule("gt", "10"), rule("empty")]).map((r) => ({
    ...r,
    value2: undefined,
    style: { ...r.style, fill: undefined, bold: undefined },
  }));
  assert.equal(hasUndefined(parseRules([rule("gt", "10"), rule("empty")])), false);
  assert.equal(hasUndefined(edited), true);
  const saved = cleanRules(edited);
  assert.equal(hasUndefined(saved), false);
  assert.equal(hasUndefined(parseRules(saved)), false);
  assert.deepEqual(saved[0], { id: "gt", range: { c0: 0, c1: 0, r0: 0, r1: 4 }, kind: "gt", value: "10", style: {} });

  // Ranges follow inserts, deletes and moves.
  const at = (r0, r1) => [rule("gt", "1", { range: { c0: 0, c1: 0, r0, r1 } })];
  const rowsOf = (rs) => rs.map((r) => [r.range.r0, r.range.r1]);
  assert.deepEqual(rowsOf(insertRuleLines(at(2, 4), "row", 0, 1)), [[3, 5]]);
  assert.deepEqual(rowsOf(insertRuleLines(at(2, 4), "row", 3, 2)), [[2, 6]]);
  assert.deepEqual(rowsOf(insertRuleLines(at(2, 4), "row", 5, 1)), [[2, 4]]);
  assert.deepEqual(insertRuleLines(at(2, 4), "col", 0, 1)[0].range, { c0: 1, c1: 1, r0: 2, r1: 4 });
  assert.deepEqual(rowsOf(deleteRuleLines(at(2, 4), "row", 0, 0)), [[1, 3]]);
  assert.deepEqual(rowsOf(deleteRuleLines(at(2, 4), "row", 3, 3)), [[2, 3]]);
  assert.deepEqual(rowsOf(deleteRuleLines(at(2, 4), "row", 1, 2)), [[1, 2]]);
  assert.deepEqual(rowsOf(deleteRuleLines(at(2, 4), "row", 4, 6)), [[2, 3]]);
  assert.deepEqual(rowsOf(deleteRuleLines(at(2, 2), "row", 0, 0)), [[1, 1]]);
  assert.deepEqual(deleteRuleLines(at(2, 3), "row", 2, 3), []);
  assert.deepEqual(rowsOf(moveRuleLines(at(0, 1), "row", (i) => i + 2)), [[2, 3]]);
  assert.deepEqual(rowsOf(moveRuleLines(at(0, 1), "row", (i) => (i === 0 ? 3 : i))), [[1, 3]]);

  // Grid edits carry rules along.
  const grid = {
    colWidths: [100, 100],
    rowHeights: [28, 28, 28],
    cells: {},
    styles: {},
    conditional: at(1, 2),
  };
  assert.deepEqual(rowsOf(insertLines(grid, "row", 0, 1).conditional), [[2, 3]]);
  assert.deepEqual(rowsOf(deleteLines(grid, "row", 0, 0).conditional), [[0, 1]]);
  assert.deepEqual(rowsOf(moveLines(grid, "row", 0, 0, 2).conditional), [[0, 1]]);
  assert.equal(insertLines({ ...grid, conditional: undefined }, "row", 0, 1).conditional, undefined);
}

// Formula editing: suggestions, pointing at cells, selection summary.
{
  assert.ok(FUNCTION_LIST.length >= 20);
  assert.ok(FUNCTION_LIST.every((f) => f.signature.startsWith(`${f.name}(`)));
  const names = (text, caret = text.length) => suggestFunctions(text, caret)?.items.map((i) => i.name);
  assert.deepEqual(names("=SU"), ["SUM", "SUMIF"]);
  assert.deepEqual(names("=su"), ["SUM", "SUMIF"]);
  assert.deepEqual(names("=1+AV"), ["AVERAGE", "AVERAGEIF"]);
  assert.deepEqual(names("=SUM(A1)+CO"), ["COUNT", "COUNTIF", "CONCAT"]);
  assert.equal(names("SU"), undefined);
  assert.equal(names("="), undefined);
  assert.equal(names("=ZZZ"), undefined);
  assert.equal(names('="SU'), undefined);
  assert.equal(names("=A1SU"), undefined);
  assert.equal(names("=SUM(", 5), undefined);
  assert.deepEqual(names("=SU+1", 3), ["SUM", "SUMIF"]);

  const found = suggestFunctions("=SU", 3);
  assert.deepEqual(applySuggestion("=SU", found, "SUM"), { text: "=SUM(", caret: 5 });
  const mid = suggestFunctions("=SU(A1)", 3);
  assert.deepEqual(applySuggestion("=SU(A1)", mid, "SUM"), { text: "=SUM(A1)", caret: 5 });
  assert.deepEqual(applySuggestion("=1+SU", suggestFunctions("=1+SU", 5), "SUMIF"), { text: "=1+SUMIF(", caret: 9 });

  assert.equal(refLabel({ col: 0, row: 0 }, { col: 0, row: 0 }), "A1");
  assert.equal(refLabel({ col: 0, row: 0 }, { col: 0, row: 2 }), "A1:A3");
  assert.equal(refLabel({ col: 2, row: 3 }, { col: 0, row: 1 }), "A2:C4");

  assert.equal(canPointAt("=SUM(", 5), true);
  assert.equal(canPointAt("=", 1), true);
  assert.equal(canPointAt("=A1+", 4), true);
  assert.equal(canPointAt("=A1, ", 5), true);
  assert.equal(canPointAt("=A1", 3), false);
  assert.equal(canPointAt("A1+", 3), false);
  assert.equal(canPointAt('="a+', 4), false);
  assert.equal(canPointAt("=SUM(A1", 7, { start: 5, end: 7 }), true);
  assert.equal(canPointAt("=SUM(A1", 7, { start: 5, end: 6 }), false);

  const first = insertRef("=SUM()", 5, "A1");
  assert.deepEqual(first, { text: "=SUM(A1)", caret: 7, span: { start: 5, end: 7 } });
  const dragged = insertRef(first.text, first.caret, "A1:A3", first.span);
  assert.deepEqual(dragged, { text: "=SUM(A1:A3)", caret: 10, span: { start: 5, end: 10 } });
  assert.equal(insertRef("=", 1, "B2").text, "=B2");

  const values = { A1: "1", A2: "2", A3: "3", A4: "x", B1: "=A1+A2" };
  const shown = (key) => values[key] === "=A1+A2" ? "3" : (values[key] ?? "");
  assert.deepEqual(summarizeSelection([{ c0: 0, c1: 0, r0: 0, r1: 3 }], shown), { sum: 6, average: 2, count: 4 });
  assert.equal(summarizeSelection([{ c0: 0, c1: 0, r0: 0, r1: 0 }], shown), null);
  assert.deepEqual(summarizeSelection([{ c0: 0, c1: 1, r0: 0, r1: 0 }], shown), { sum: 4, average: 2, count: 2 });
  assert.deepEqual(summarizeSelection([{ c0: 0, c1: 0, r0: 3, r1: 3 }, { c0: 0, c1: 0, r0: 3, r1: 4 }], shown), { sum: 0, average: null, count: 1 });
  // Overlapping ranges count a cell once.
  assert.deepEqual(
    summarizeSelection([{ c0: 0, c1: 0, r0: 0, r1: 1 }, { c0: 0, c1: 0, r0: 1, r1: 2 }], shown),
    { sum: 6, average: 2, count: 3 },
  );
  // A merge is one cell.
  assert.equal(summarizeSelection([{ c0: 0, c1: 1, r0: 0, r1: 0 }], shown, [{ c0: 0, c1: 1, r0: 0, r1: 0 }]), null);
}

{
  // Checkbox and date cells.
  assert.equal(show({ B1: "TRUE", B2: "FALSE", B3: "TRUE", C1: "=COUNTIF(B1:B5,TRUE)" }, "C1"), "2");
  assert.equal(show({ B1: "TRUE", B2: "FALSE", C1: "=B1+B2" }, "C1"), "1");
  assert.equal(show({ C1: "2026-12-02", D1: "=C1+7" }, "D1"), "46365");
  assert.equal(formatCellValue("46365", { numFmt: "date-long" }), "Dec 9, 2026");
  assert.equal(show({ C1: "2026-12-02", D1: "=C1+7" }, "C1"), "2026-12-02");

  assert.equal(isChecked("true"), true);
  assert.equal(isChecked("FALSE"), false);
  assert.equal(isChecked(""), false);
  assert.equal(toggledCheckbox(""), "TRUE");
  assert.equal(toggledCheckbox("TRUE"), "FALSE");

  const types = { 0: { type: "checkbox" }, 2: { type: "date" } };
  assert.equal(resolveCellType(undefined, types, false, 0, 0), "checkbox");
  assert.equal(resolveCellType(undefined, types, true, 0, 0), "text");
  assert.equal(resolveCellType(undefined, types, true, 0, 1), "checkbox");
  assert.equal(resolveCellType({ type: "text" }, types, true, 0, 1), "text");
  assert.equal(resolveCellType({ type: "date" }, types, true, 1, 1), "date");
  assert.equal(resolveCellType(undefined, undefined, false, 5, 5), "text");

  // Dates default to the long format; other text and formats are left alone.
  assert.equal(cellDisplay("2026-12-02", "2026-12-02", undefined, "date"), "Dec 2, 2026");
  assert.equal(cellDisplay("=C1+7", "46365", undefined, "date"), "Dec 9, 2026");
  assert.equal(cellDisplay("2026-12-02", "2026-12-02", { numFmt: "date-mdy" }, "date"), "12/02/2026");
  assert.equal(cellDisplay("soon", "soon", undefined, "date"), "soon");
  assert.equal(cellDisplay("5", "5", undefined, "date"), "5");
  assert.equal(cellDisplay("2026-12-02", "2026-12-02", undefined, "text"), "2026-12-02");

  // A whole-column selection sets the column type; a partial one sets per-cell types.
  const col0 = [{ c0: 0, c1: 0, r0: 0, r1: 4 }];
  const set = applyCellType({ A1: { type: "date", bold: true } }, undefined, col0, "checkbox", 5, false);
  assert.deepEqual(set.columnTypes, { 0: { type: "checkbox" } });
  assert.deepEqual(set.styles, { A1: { bold: true } });
  const cell = applyCellType({}, set.columnTypes, [{ c0: 0, c1: 0, r0: 2, r1: 2 }], "text", 5, false);
  assert.deepEqual(cell.styles, { A3: { type: "text" } });
  assert.deepEqual(cell.columnTypes, { 0: { type: "checkbox" } });
  const same = applyCellType(cell.styles, cell.columnTypes, [{ c0: 0, c1: 0, r0: 2, r1: 2 }], "checkbox", 5, false);
  assert.deepEqual(same.styles, {});
  assert.deepEqual(applyCellType({}, cell.columnTypes, col0, "text", 5, false).columnTypes, {});
  assert.deepEqual(applyCellType({}, undefined, [{ c0: 1, c1: 1, r0: 0, r1: 1 }], "date", 5, false).styles, {
    B1: { type: "date" },
    B2: { type: "date" },
  });
  // A header-row cell in a typed column gets an explicit type only when it differs from text.
  assert.deepEqual(applyCellType({}, { 0: { type: "checkbox" } }, [{ c0: 0, c1: 0, r0: 0, r1: 0 }], "checkbox", 5, true).styles, {
    A1: { type: "checkbox" },
  });

  // Saved values carry no undefined at any depth.
  const clean = cleanColumnTypes({ 0: { type: "date", listId: undefined }, 1: { type: "text" }, 2: { type: "dropdown", listId: "l1" } });
  assert.deepEqual(clean, { 0: { type: "date" }, 2: { type: "dropdown", listId: "l1" } });
  assert.equal(JSON.stringify(set.styles), JSON.stringify(JSON.parse(JSON.stringify(set.styles))));
  assert.ok(!Object.values(clean).some((e) => Object.values(e).includes(undefined)));
  const patched = applyCellType({ A1: { type: "date" } }, undefined, [{ c0: 0, c1: 0, r0: 0, r1: 0 }], "text", 5, false);
  assert.ok(!("type" in (patched.styles.A1 ?? {})) && !("listId" in (patched.styles.A1 ?? {})));

  // Column types follow column insert, delete and move.
  const ct = { 1: { type: "checkbox" }, 3: { type: "date" } };
  assert.deepEqual(insertColumnTypes(ct, 1, 2), { 3: { type: "checkbox" }, 5: { type: "date" } });
  assert.deepEqual(insertColumnTypes(ct, 2, 1), { 1: { type: "checkbox" }, 4: { type: "date" } });
  assert.deepEqual(deleteColumnTypes(ct, 1, 2), { 1: { type: "date" } });
  assert.deepEqual(deleteColumnTypes(ct, 3, 3), { 1: { type: "checkbox" } });
  assert.deepEqual(moveColumnTypes(ct, (i) => (i === 1 ? 3 : i === 3 ? 1 : i)), { 3: { type: "checkbox" }, 1: { type: "date" } });

  const g = { colWidths: [100, 100, 100, 100], rowHeights: [28], cells: {}, styles: {}, columnTypes: ct };
  assert.deepEqual(insertLines(g, "col", 0, 1).columnTypes, { 2: { type: "checkbox" }, 4: { type: "date" } });
  assert.deepEqual(insertLines(g, "row", 0, 1).columnTypes, ct);
  assert.deepEqual(deleteLines(g, "col", 0, 0).columnTypes, { 0: { type: "checkbox" }, 2: { type: "date" } });
  assert.deepEqual(moveLines(g, "col", 1, 1, 2).columnTypes, { 2: { type: "checkbox" }, 3: { type: "date" } });
  // Dropdown lists: applying a list, renaming, deleting and reordering options.
  const list = makeList("l1", "Status", ["To do", "Doing", "Done"]);
  assert.deepEqual(list.options.map((o) => o.value), ["To do", "Doing", "Done"]);
  assert.equal(optionFor(list, "Doing")?.value, "Doing");
  assert.equal(optionFor(list, "doing"), undefined);
  assert.equal(optionFor(list, ""), undefined);
  const colC = [{ c0: 2, c1: 2, r0: 0, r1: 4 }];
  const dd = applyCellType({}, undefined, colC, "dropdown", 5, false, "l1");
  assert.deepEqual(dd.columnTypes, { 2: { type: "dropdown", listId: "l1" } });
  assert.equal(cellListId(undefined, dd.columnTypes, false, 2, 1), "l1");
  assert.equal(cellListId(undefined, dd.columnTypes, true, 2, 0), undefined);
  assert.equal(cellListId(undefined, dd.columnTypes, false, 1, 1), undefined);
  const own = applyCellType({}, undefined, [{ c0: 0, c1: 0, r0: 1, r1: 1 }], "dropdown", 5, false, "l2");
  assert.deepEqual(own.styles, { A2: { type: "dropdown", listId: "l2" } });
  assert.equal(cellListId(own.styles.A2, {}, false, 0, 1), "l2");
  // A cell already on the column's list stores nothing; one on another list stores its own.
  assert.deepEqual(applyCellType({}, dd.columnTypes, [{ c0: 2, c1: 2, r0: 1, r1: 1 }], "dropdown", 5, false, "l1").styles, {});
  assert.deepEqual(applyCellType({}, dd.columnTypes, [{ c0: 2, c1: 2, r0: 1, r1: 1 }], "dropdown", 5, false, "l2").styles, {
    C2: { type: "dropdown", listId: "l2" },
  });
  assert.deepEqual(applyCellType(own.styles, undefined, [{ c0: 0, c1: 0, r0: 1, r1: 1 }], "text", 5, false).styles, {});

  // Rename updates only dropdown cells on that list holding the old text.
  const renamed = renameOption(list, 1, " In progress ");
  assert.deepEqual([renamed.from, renamed.to], ["Doing", "In progress"]);
  assert.deepEqual(renamed.list.options.map((o) => o.value), ["To do", "In progress", "Done"]);
  assert.equal(renameOption(list, 1, "Done"), null);
  assert.equal(renameOption(list, 1, "  "), null);
  assert.equal(renameOption(list, 1, "Doing"), null);
  const ddCells = { C1: "Doing", C2: "Done", C3: "Doing", D1: "Doing", A2: "Doing", A3: "Doing" };
  const ddStyles = { A2: { type: "dropdown", listId: "l2" } };
  const after = renameInCells(ddCells, ddStyles, dd.columnTypes, false, "l1", "Doing", "In progress");
  assert.deepEqual(after, { C1: "In progress", C2: "Done", C3: "In progress", D1: "Doing", A2: "Doing", A3: "Doing" });
  assert.equal(renameInCells(ddCells, ddStyles, dd.columnTypes, true, "l1", "Doing", "X").C1, "Doing");
  assert.equal(renameInCells(ddCells, ddStyles, dd.columnTypes, false, "l2", "Doing", "X").A2, "X");

  // Deleting an option leaves cell text alone; the text just stops matching a tag.
  const withoutDone = removeOption(list, 2);
  assert.deepEqual(withoutDone.options.map((o) => o.value), ["To do", "Doing"]);
  assert.equal(optionFor(withoutDone, "Done"), undefined);
  assert.deepEqual(ddCells.C2, "Done");

  // Reordering and remapping a deleted list's references.
  assert.deepEqual(moveOption(list, 0, 1).options.map((o) => o.value), ["Doing", "To do", "Done"]);
  assert.equal(moveOption(list, 0, -1), list);
  assert.equal(moveOption(list, 2, 1), list);
  assert.equal(addOption(list).options[3].value, "Option 4");
  assert.equal(addOption({ ...list, options: [{ value: "Option 1" }] }).options[1].value, "Option 2");
  const dropped = dropListReferences({ ...ddStyles, B1: { bold: true }, A5: { type: "dropdown", listId: "l2", bold: true } }, dd.columnTypes, "l2");
  assert.deepEqual(dropped.styles, { B1: { bold: true }, A5: { bold: true } });
  assert.deepEqual(dropped.columnTypes, dd.columnTypes);
  assert.deepEqual(dropListReferences({}, dd.columnTypes, "l1").columnTypes, {});

  // Saved lists carry no undefined at any depth.
  const dirty = [{ id: "l1", name: "S", options: [{ value: "a", color: undefined }, { value: "b", color: "note-2" }] }];
  const cleanedLists = cleanLists(dirty);
  assert.deepEqual(cleanedLists, [{ id: "l1", name: "S", options: [{ value: "a" }, { value: "b", color: "note-2" }] }]);
  const noUndefined = (v) => JSON.stringify(v) === JSON.stringify(JSON.parse(JSON.stringify(v))) && !JSON.stringify(v, (_, x) => (x === undefined ? "UNDEF" : x)).includes("UNDEF");
  assert.ok(noUndefined(cleanedLists));
  assert.ok(!("color" in recolorOption(list, 0, undefined).options[0]));
  assert.equal(recolorOption(list, 0, "#112233").options[0].color, "#112233");
  assert.ok(noUndefined(recolorOption(list, 0, undefined)));
  assert.ok(noUndefined(dd.styles) && noUndefined(own.styles) && noUndefined(dd.columnTypes));
}

{
  assert.equal(normalizeCellLink("  https://example.com/a  "), "https://example.com/a");
  assert.equal(normalizeCellLink("mailto:a@b.co"), "mailto:a@b.co");
  assert.equal(normalizeCellLink("example.com/x"), "https://example.com/x");
  assert.equal(normalizeCellLink("skylines://note/abc"), "skylines://note/abc");
  for (const bad of ["", "   ", "javascript:alert(1)", "hello world", "ftp://x.com", "skylines://nope/1"]) {
    assert.equal(normalizeCellLink(bad), null, bad);
  }
  assert.deepEqual(cellLinkTarget("skylines://note/abc"), { kind: "reference", reference: { kind: "note", id: "abc" } });
  assert.deepEqual(cellLinkTarget("https://example.com"), { kind: "web", href: "https://example.com" });
  assert.equal(cellLinkTarget("javascript:x"), null);
  assert.equal(cellLinkTarget(undefined), null);
  assert.equal(normalizeComment("  check \n"), "check");
  assert.equal(normalizeComment("   "), undefined);

  // Removing a link or comment deletes the key, so nothing undefined is saved.
  const a1 = { c0: 0, c1: 0, r0: 0, r1: 0 };
  const linked = patchStyles({}, [a1], { link: "https://example.com", comment: "check" });
  assert.deepEqual(linked, { A1: { link: "https://example.com", comment: "check" } });
  const unlinked = patchStyles(linked, [a1], { link: undefined });
  assert.deepEqual(unlinked, { A1: { comment: "check" } });
  assert.ok(!("link" in unlinked.A1));
  assert.deepEqual(patchStyles(unlinked, [a1], { comment: undefined }), {});
}

{
  // Comparator: numbers, then text (case-insensitive), then blanks, in both directions.
  const sortWords = (values, dir) => sortedRows(0, values.length - 1, (r) => values[r], dir).map((r) => values[r]);
  assert.deepEqual(sortWords(["b", "10", "", "A", "2", "c"], "asc"), ["2", "10", "A", "b", "c", ""]);
  assert.deepEqual(sortWords(["b", "10", "", "A", "2", "c"], "desc"), ["10", "2", "c", "b", "A", ""]);
  assert.equal(compareValues("a", "A"), 0);
  assert.ok(compareValues("9", "10") < 0);
  assert.ok(compareValues("x", "") < 0 && compareValues("x", "", "desc") < 0);
  // Stable: equal keys keep their original order.
  assert.deepEqual(sortedRows(0, 3, (r) => ["a", "A", "a", "B"][r], "asc"), [0, 1, 2, 3]);
  assert.deepEqual(sortedRows(0, 3, (r) => ["a", "A", "a", "B"][r], "desc"), [3, 0, 1, 2]);

  // Name/Qty header kept, c/3, a/1, b/2 sorted by column A; every cell, style, height and formula follows.
  const sortGrid = {
    colWidths: [100, 100, 100],
    rowHeights: [28, 30, 32, 34, 28],
    cells: { A1: "Name", B1: "Qty", A2: "c", B2: "3", A3: "a", B3: "1", A4: "b", B4: "2", C2: "=B3+B4", C5: "=SUM(B2:B4)", A5: "=A3" },
    styles: { A3: { link: "https://example.com", comment: "x" }, B4: { bold: true } },
    merges: [],
    conditional: [],
    columnTypes: {},
  };
  const display = (g) => getCellDisplay(g.cells, 3, 5);
  const sorted = sortRowsBy(sortGrid, 1, 3, 0, "asc", (c, r) => display(sortGrid)(cellKey(c, r)));
  assert.ok(sorted.ok);
  const g = sorted.grid;
  assert.deepEqual([g.cells.A1, g.cells.A2, g.cells.A3, g.cells.A4], ["Name", "a", "b", "c"]);
  assert.deepEqual([g.cells.B2, g.cells.B3, g.cells.B4], ["1", "2", "3"]);
  assert.deepEqual(g.rowHeights, [28, 32, 34, 30, 28]);
  assert.deepEqual(g.styles, { A2: { link: "https://example.com", comment: "x" }, B3: { bold: true } });
  // A formula follows the cell it points at, wherever it lives.
  assert.equal(g.cells.C4, "=B2+B3");
  assert.equal(g.cells.A5, "=A2");
  assert.equal(g.cells.C5, "=SUM(B2:B4)");
  assert.equal(display(g)("C4"), "3");

  // Ranges keep their address, so a total over the sorted rows still covers them all.
  const totals = { ...sortGrid, cells: { ...sortGrid.cells, B5: "=SUM(B2:B4)", D1: "=SUM(B3:B6)", D2: "=B2" } };
  const totalSort = sortRowsBy(totals, 1, 3, 0, "asc", (c, r) => totals.cells[cellKey(c, r)] ?? "");
  assert.equal(totalSort.grid.cells.B5, "=SUM(B2:B4)");
  assert.equal(getCellDisplay(totalSort.grid.cells, 4, 5)("B5"), "6");
  assert.equal(totalSort.grid.cells.D1, "=SUM(B3:B6)");
  assert.equal(totalSort.grid.cells.D4, "=B4");
  const ruled = { ...sortGrid, conditional: [{ id: "r", range: { c0: 1, c1: 1, r0: 1, r1: 3 }, kind: "gt", value: "1", style: {} }] };
  const ruledSort = sortRowsBy(ruled, 1, 3, 0, "asc", (c, r) => ruled.cells[cellKey(c, r)] ?? "");
  assert.deepEqual(ruledSort.grid.conditional[0].range, { c0: 1, c1: 1, r0: 1, r1: 3 });
  // A manual move still rewrites range endpoints.
  assert.equal(moveLines({ ...sortGrid, cells: { A1: "=SUM(B2:B3)" } }, "row", 1, 1, 2).cells.A1, "=SUM(B3:B2)");

  // A merge crossing the sorted rows refuses; one outside them doesn't.
  const merged = { ...sortGrid, merges: [{ c0: 0, c1: 1, r0: 2, r1: 2 }] };
  assert.deepEqual(sortRowsBy(merged, 1, 3, 0, "asc", (c, r) => sortGrid.cells[cellKey(c, r)] ?? ""), { ok: false, reason: "merges" });
  const outside = { ...sortGrid, merges: [{ c0: 0, c1: 1, r0: 0, r1: 0 }] };
  assert.ok(sortRowsBy(outside, 1, 3, 0, "asc", (c, r) => sortGrid.cells[cellKey(c, r)] ?? "").ok);
  // Already sorted: nothing to do.
  assert.deepEqual(sortRowsBy(sortGrid, 0, 0, 0, "asc", () => ""), { ok: false, reason: "nothing" });

  // Hidden indices follow insert, delete and move.
  assert.deepEqual(insertHidden([1, 3], 2, 2), [1, 5]);
  assert.deepEqual(deleteHidden([1, 3, 4], 3, 3), [1, 3]);
  assert.deepEqual(deleteHidden([1, 3], 1, 2), [1]);
  assert.deepEqual(moveHidden([0, 2], (i) => (i === 0 ? 2 : i === 2 ? 1 : i)), [1, 2]);
  assert.deepEqual(hiddenRuns([5, 1, 2, 3]), [[1, 3], [5, 5]]);
  assert.deepEqual(setHidden([1], [2, 9], true, 5), [1, 2, 9]);
  assert.deepEqual(setHidden([1, 2], [1], false, 5), [2]);
  const hid = { ...sortGrid, hiddenRows: [2], hiddenCols: [1] };
  assert.deepEqual(insertLines(hid, "row", 0, 1).hiddenRows, [3]);
  assert.deepEqual(deleteLines(hid, "col", 0, 0).hiddenCols, [0]);
  assert.deepEqual(moveLines(hid, "row", 2, 2, 0).hiddenRows, [0]);
  // Hidden lines take no space.
  assert.equal(hid.hiddenRows && insertLines(hid, "row", 0, 0).h, 24 + 28 + 30 + 34 + 28);
  assert.equal(insertLines(hid, "col", 0, 0).w, 36 + 100 + 100);
  // Sorting carries the hidden rows with their rows.
  assert.deepEqual(sortRowsBy({ ...sortGrid, hiddenRows: [2] }, 1, 3, 0, "asc", (c, r) => sortGrid.cells[cellKey(c, r)] ?? "").grid.hiddenRows, [1]);

  // Filters.
  const status = ["Status", "done", "todo", "done", "", "Done"];
  const at = (c, r) => (c === 1 ? status[r] : "");
  const distinct = distinctValues((r) => status[r], 1, 5);
  assert.deepEqual(distinct, { values: ["done", "Done", "todo"], blanks: true });
  assert.equal(matchesFilter({ contains: "DO" }, "todo"), true);
  assert.equal(matchesFilter({ values: ["done"] }, "Done"), false);
  assert.equal(matchesFilter({ values: ["done"], contains: "x" }, "done"), false);
  assert.deepEqual(buildFilter(["", "done", "Done", "todo"], ["", "done", "Done", "todo"], " "), null);
  assert.deepEqual(buildFilter(["done"], ["", "done", "todo"], ""), { values: ["done"] });
  assert.deepEqual(buildFilter(["done", "todo"], ["done", "todo"], "o"), { contains: "o" });
  const only = withColumnFilter({}, 1, { values: ["done"] });
  assert.deepEqual(filteredRows(only, at, 1, 5), [2, 4, 5]);
  assert.deepEqual(filteredRows({ 1: { values: ["", "done"] } }, at, 1, 5), [2, 5]);
  assert.deepEqual(filteredRows(withColumnFilter(only, 1, null), at, 1, 5), []);
  // Two columns both apply.
  assert.deepEqual(filteredRows({ ...only, 0: { contains: "zzz" } }, at, 1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(cleanFilters({ 1: { values: ["a", 3], contains: "" }, x: {}, 2: null, 3: { contains: "q" } }), {
    1: { values: ["a"] },
    3: { contains: "q" },
  });
  assert.deepEqual(insertFilterCols({ 1: { contains: "a" } }, 1, 2), { 3: { contains: "a" } });
  assert.deepEqual(deleteFilterCols({ 1: { contains: "a" }, 2: { contains: "b" } }, 1, 1), { 1: { contains: "b" } });
  assert.deepEqual(moveFilterCols({ 0: { contains: "a" } }, (i) => (i === 0 ? 2 : i)), { 2: { contains: "a" } });
  // A filtered row stays hidden after an edit until the filter is reapplied, and is separate from hand-hidden rows.
  const filt = { ...sortGrid, filters: { 1: { values: ["done"] } }, filteredRows: [2], hiddenRows: [3] };
  assert.equal(insertLines(filt, "row", 0, 0).h, 24 + 28 + 30 + 28);
  assert.deepEqual(insertLines(filt, "row", 0, 1).filteredRows, [3]);
  assert.deepEqual(insertLines(filt, "row", 0, 1).hiddenRows, [4]);
  assert.deepEqual(deleteLines(filt, "row", 2, 2).filteredRows, []);
  assert.deepEqual(moveLines(filt, "row", 2, 2, 0).filteredRows, [0]);
  assert.deepEqual(insertLines(filt, "col", 0, 1).filters, { 2: { values: ["done"] } });
  assert.deepEqual(deleteLines(filt, "col", 1, 1).filters, {});
  assert.deepEqual(deleteLines(filt, "col", 1, 1).filteredRows, []);
  assert.deepEqual(moveLines(filt, "col", 1, 1, 0).filters, { 0: { values: ["done"] } });
  const sortedFilt = sortRowsBy(filt, 1, 3, 0, "asc", (c, r) => sortGrid.cells[cellKey(c, r)] ?? "");
  assert.deepEqual(sortedFilt.grid.filteredRows, [1]);
  assert.deepEqual(sortedFilt.grid.filters, { 1: { values: ["done"] } });
}

// Fill handle series.
{
  const fill = (values, count, { copy = false, reverse = false } = {}) => {
    const n = values.length;
    const lines = values.map((value, i) => ({ value, index: reverse ? 10 + i : i }));
    const source = reverse ? [...lines].reverse() : lines;
    const targets = Array.from({ length: count }, (_, k) => (reverse ? 10 - 1 - k : n + k));
    return extendLine(source, targets, copy, "row", reverse).map((f) => f.value);
  };
  assert.deepEqual(fill(["1", "2"], 3), ["3", "4", "5"]);
  assert.deepEqual(fill(["5"], 3), ["5", "5", "5"]);
  assert.deepEqual(fill(["2", "4", "6"], 2), ["8", "10"]);
  assert.deepEqual(fill(["10", "7"], 2), ["4", "1"]);
  assert.deepEqual(fill(["0.1", "0.2"], 2), ["0.3", "0.4"]);
  assert.deepEqual(fill(["1", "2", "4"], 4), ["1", "2", "4", "1"]);
  assert.deepEqual(fill(["1", "2"], 4, { copy: true }), ["1", "2", "1", "2"]);
  assert.deepEqual(fill(["Item 1"], 2), ["Item 2", "Item 3"]);
  assert.deepEqual(fill(["Item 08"], 3), ["Item 09", "Item 10", "Item 11"]);
  assert.deepEqual(fill(["Q1", "Q3"], 2), ["Q5", "Q7"]);
  assert.deepEqual(fill(["a 1", "b 2"], 2), ["a 1", "b 2"]);
  assert.deepEqual(fill(["Item 1"], 2, { copy: true }), ["Item 1", "Item 1"]);
  assert.deepEqual(fill(["Mon"], 3), ["Tue", "Wed", "Thu"]);
  assert.deepEqual(fill(["Sat"], 3), ["Sun", "Mon", "Tue"]);
  assert.deepEqual(fill(["Monday", "Wednesday"], 2), ["Friday", "Sunday"]);
  assert.deepEqual(fill(["January"], 2), ["February", "March"]);
  assert.deepEqual(fill(["nov"], 3), ["dec", "jan", "feb"]);
  assert.deepEqual(fill(["DEC"], 2), ["JAN", "FEB"]);
  assert.deepEqual(fill(["Apr", "May"], 2), ["Jun", "Jul"]);
  assert.deepEqual(fill(["May"], 1), ["June"]);
  assert.deepEqual(fill(["Mon", "Foo"], 2), ["Mon", "Foo"]);
  assert.deepEqual(fill(["2024-02-27"], 3), ["2024-02-28", "2024-02-29", "2024-03-01"]);
  assert.deepEqual(fill(["2024-01-01", "2024-01-08"], 2), ["2024-01-15", "2024-01-22"]);
  assert.deepEqual(fill(["2024-01-01", "2024-01-03", "2024-01-09"], 2), ["2024-01-01", "2024-01-03"]);
  assert.deepEqual(fill(["x", "y"], 3), ["x", "y", "x"]);
  assert.deepEqual(fill(["", "1"], 2), ["", "1"]);
  // Dragging up or left continues backwards, and repeats start from the cell nearest the targets.
  assert.deepEqual(fill(["3", "4"], 2, { reverse: true }), ["2", "1"]);
  assert.deepEqual(fill(["Tue"], 2, { reverse: true }), ["Mon", "Sun"]);
  assert.deepEqual(fill(["Item 3"], 2, { reverse: true }), ["Item 2", "Item 1"]);
  assert.deepEqual(fill(["x", "y"], 3, { reverse: true }), ["y", "x", "y"]);
  assert.deepEqual(fill(["1", "2"], 2, { reverse: true, copy: true }), ["2", "1"]);
  assert.deepEqual(fill(["5"], 2, { reverse: true }), ["5", "5"]);
  // Formulas shift by the real distance and ignore series detection.
  const formulas = extendLine([{ value: "=A1*2", index: 0 }], [1, 2], false, "row").map((f) => f.value);
  assert.deepEqual(formulas, ["=A2*2", "=A3*2"]);
  assert.deepEqual(extendLine([{ value: "=A1+$B$1", index: 0 }], [1], false, "col").map((f) => f.value), ["=B1+$B$1"]);
  assert.deepEqual(extendLine([{ value: "=A5", index: 4 }], [3, 2], false, "row").map((f) => f.value), ["=A4", "=A3"]);
  assert.deepEqual(
    extendLine([{ value: "=A1", index: 0 }, { value: "=A2", index: 1 }], [2, 3], true, "row").map((f) => f.value),
    ["=A3", "=A4"],
  );
  // A hidden row between the source and its target still counts in the formula shift.
  assert.deepEqual(extendLine([{ value: "=A1", index: 0 }], [2], false, "row").map((f) => f.value), ["=A3"]);

  // A 2-D fill goes line by line, copies styles and clears target cells the source leaves empty.
  const bold = { bold: true };
  const grid = {
    cells: { A1: "1", B1: "Mon", A2: "2", B2: "Tue", A4: "old", C3: "keep" },
    styles: { A1: bold, A4: { italic: true } },
  };
  const down = fillRange({
    ...grid,
    source: { c0: 0, c1: 1, r0: 0, r1: 1 },
    axis: "row",
    reverse: false,
    sourceLines: [0, 1],
    targetLines: [2, 3, 4],
    copyOnly: false,
  });
  assert.deepEqual(down.cells, { A1: "1", B1: "Mon", A2: "2", B2: "Tue", A3: "3", B3: "Wed", A4: "4", B4: "Thu", A5: "5", B5: "Fri", C3: "keep" });
  assert.deepEqual(down.styles, { A1: bold, A3: bold, A5: bold });
  assert.equal(grid.cells.A4, "old");
  const left = fillRange({
    cells: { C1: "=C2", D1: "x" },
    styles: {},
    source: { c0: 2, c1: 3, r0: 0, r1: 0 },
    axis: "col",
    reverse: true,
    sourceLines: [2, 3],
    targetLines: [1, 0],
    copyOnly: false,
  });
  assert.deepEqual(left.cells, { C1: "=C2", D1: "x", B1: "x", A1: "=A2" });
  // A skipped (hidden) target line is simply absent from targetLines; the series continues over the visible ones.
  const skip = fillRange({
    cells: { A1: "1", A2: "2" },
    styles: {},
    source: { c0: 0, c1: 0, r0: 0, r1: 1 },
    axis: "row",
    reverse: false,
    sourceLines: [0, 1],
    targetLines: [2, 4],
    copyOnly: false,
  });
  assert.deepEqual(skip.cells, { A1: "1", A2: "2", A3: "3", A5: "4" });
}

// CSV
assert.deepEqual(parseCsv('name,qty\n"a, b",1\n"c\nd",2'), [["name", "qty"], ["a, b", "1"], ["c\nd", "2"]]);
assert.deepEqual(parseCsv('a,"say ""hi"""\r\nb,c\r\n'), [["a", 'say "hi"'], ["b", "c"]]);
assert.deepEqual(parseCsv("a;b;c\n1;2,5;3"), [["a", "b", "c"], ["1", "2,5", "3"]]);
assert.equal(detectDelimiter('"a;b",c;d,e,f'), ",");
assert.equal(detectDelimiter("a\tb\tc"), "\t");
assert.deepEqual(parseCsv("﻿x,y\n1,2\n"), [["x", "y"], ["1", "2"]]);
assert.deepEqual(parseCsv("a,b,c\n1\n1,2,3,4"), [["a", "b", "c", ""], ["1", "", "", ""], ["1", "2", "3", "4"]]);
assert.deepEqual(parseCsv("a,,\n,,"), [["a", "", ""], ["", "", ""]]);
assert.deepEqual(parseCsv(""), []);
assert.equal(toCsv([["a", "b,c"], ['q"r', "x\ny"]]), 'a,"b,c"\r\n"q""r","x\ny"\r\n');
for (const rows of [
  [["name", "qty"], ["a, b", "1"], ["c\nd", "2"]],
  [['"quoted"', "", "tab\there"], ["x\r\ny", "plain", ";semi"]],
]) {
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
}
assert.equal(csvFileName(undefined), "table.csv");
assert.equal(csvFileName("Q1: a/b?"), "Q1 ab.csv");

// References between tables
{
  const tables = {
    t1: { name: "Budget", cells: { B2: "10", B3: "5", A1: "x", A2: "3" }, cols: 4, rows: 5 },
    t2: { name: "My Table", cells: { A1: "7" }, cols: 2, rows: 2 },
    t3: { name: "Table1", cells: { A1: "4" }, cols: 2, rows: 2 },
  };
  const dataOf = (id) => (tables[id] ? { cells: tables[id].cells, cols: tables[id].cols, rows: tables[id].rows } : null);
  const env = {
    byId: dataOf,
    byName: (name) => {
      const id = Object.keys(tables).find((k) => tables[k].name.toLowerCase() === name.toLowerCase());
      return id ? { id, data: dataOf(id) } : null;
    },
    nameOf: (id) => tables[id]?.name ?? null,
  };
  const link = (formula, extra = {}, selfId = "me") =>
    createCellDisplay({ ...extra, A1: formula }, 5, 6, env, selfId)("A1");

  assert.equal(link("=Budget!B2*2"), "20");
  assert.equal(link("=budget!b2*2"), "20");
  assert.equal(link("=[[tbl:t1]]!B2*2"), "20");
  assert.equal(link("=SUM(Budget!B2:B3)"), "15");
  assert.equal(link("=SUM(Budget!B2:B3)+B1", { B1: "1" }), "16");
  assert.equal(link("='My Table'!A1+Table1!A1"), "11");
  assert.equal(link("=COUNTIF(Budget!B2:B3,\">6\")"), "1");
  assert.equal(link("=SUMIF(Budget!A2:A3,\">1\",Budget!B2:B3)"), "10");
  assert.equal(link("=VLOOKUP(3,Budget!A2:B3,2,FALSE)"), "10");
  assert.equal(link("=Nope!A1"), "#NAME?");
  assert.equal(link("=[[tbl:gone]]!A1"), "#REF!");
  assert.equal(link("=Budget!Z99"), "#REF!");
  assert.equal(link("=Budget!A1"), "x");
  assert.equal(link("=IFERROR(Nope!A1,0)"), "0");
  // Without an environment a table reference can't be resolved.
  assert.equal(createCellDisplay({ A1: "=Budget!B2" }, 5, 6)("A1"), "#NAME?");
  assert.equal(createCellDisplay({ A1: "=[[tbl:t1]]!B2" }, 5, 6)("A1"), "#REF!");
  // A table reads its own cells through its own name or id.
  assert.equal(link("=[[tbl:me]]!B1*2", { B1: "4" }), "8");
  assert.equal(createCellDisplay({ A1: "=Mine!B1*2", B1: "4" }, 5, 6, { ...env, byName: (n) => (n === "Mine" ? { id: "me", data: { cells: {}, cols: 1, rows: 1 } } : env.byName(n)) }, "me")("A1"), "8");

  // A cycle through two tables is caught from either side.
  tables.t1.cells.C1 = "=[[tbl:t2]]!B1";
  tables.t2.cells.B1 = "=[[tbl:t1]]!C1";
  assert.equal(createCellDisplay(tables.t1.cells, 4, 5, env, "t1")("C1"), "#CYCLE!");
  assert.equal(createCellDisplay(tables.t2.cells, 2, 2, env, "t2")("B1"), "#CYCLE!");
  assert.equal(link("=Budget!C1"), "#CYCLE!");
  delete tables.t1.cells.C1;
  delete tables.t2.cells.B1;

  // Another table's own formulas are evaluated against its own cells.
  tables.t1.cells.D1 = "=B2+B3";
  assert.equal(link("=Budget!D1"), "15");
  tables.t1.cells.D1 = "=[[tbl:t2]]!A1+B2";
  assert.equal(link("=Budget!D1"), "17");
  delete tables.t1.cells.D1;

  // Names and ids convert both ways; renaming leaves the stored text alone.
  assert.equal(toStoredFormula("=Budget!B2*2", env), "=[[tbl:t1]]!B2*2");
  assert.equal(toStoredFormula("='My Table'!A1:A2+Table1!$A$1", env), "=[[tbl:t2]]!A1:A2+[[tbl:t3]]!$A$1");
  assert.equal(toStoredFormula("=Nope!A1", env), "=Nope!A1");
  assert.equal(toStoredFormula('="Budget!A1"&A1', env), '="Budget!A1"&A1');
  assert.equal(toDisplayFormula("=[[tbl:t1]]!B2*2", env), "=Budget!B2*2");
  assert.equal(toDisplayFormula("=SUM([[tbl:t2]]!A1:A2)", env), "=SUM('My Table'!A1:A2)");
  tables.t1.name = "Costs";
  assert.equal(toDisplayFormula("=[[tbl:t1]]!B2*2", env), "=Costs!B2*2");
  assert.equal(link("=[[tbl:t1]]!B2*2"), "20");
  assert.equal(toDisplayFormula("=[[tbl:gone]]!A1+1", env), "=#REF!+1");
  assert.equal(toDisplayFormula("=[[tbl:t1]]!A1", { ...env, nameOf: () => undefined }), "=[[tbl:t1]]!A1");
  assert.equal(toDisplayFormula("=A1+1", env), "=A1+1");
  tables.t1.name = "Budget";
  assert.equal(serializeTableName("Budget_2"), "Budget_2");
  assert.equal(serializeTableName("My Table"), "'My Table'");
  assert.equal(serializeTableName("Bob's"), "'Bob''s'");
  assert.equal(toStoredFormula("='Bob''s'!A1", { ...env, byName: (n) => (n === "Bob's" ? { id: "bob", data: dataOf("t1") } : null) }), "=[[tbl:bob]]!A1");

  // Prefixes are found through the tokenizer, so strings and plain refs are left alone.
  assert.deepEqual(tableIdsIn("=[[tbl:a]]!A1+SUM([[tbl:b-2]]!A1:B2)+[[tbl:a]]!C1"), ["a", "b-2"]);
  assert.deepEqual(tableIdsIn('="[[tbl:a]]!A1"&A1'), []);
  assert.deepEqual(referencedTableIds({ A1: "=[[tbl:a]]!A1", A2: "plain", A3: "=[[tbl:c]]!B1" }), ["a", "c"]);
  assert.equal(mapTablePrefixes("=Budget!A1+B1", () => "X!"), "=X!A1+B1");
  assert.equal(mapTablePrefixes("=Budget!A1+B1", () => null), "=#REF!+B1");
  assert.equal(mapTablePrefixes("=Budget!A1:B2", () => null), "=#REF!:B2");

  // Copying a formula shifts the relative parts and keeps the table.
  assert.equal(shiftFormula("=[[tbl:t1]]!A1+[[tbl:t1]]!$B$2:C3", 1, 1), "=[[tbl:t1]]!B2+[[tbl:t1]]!$B$2:D4");
  assert.equal(shiftFormula("=Budget!A1", 0, 1), "=Budget!B1");
  assert.equal(shiftFormula("=[[tbl:t1]]!A1", -1, 0), "=#REF!");
  assert.deepEqual(cycleRefAt("=[[tbl:t1]]!A1", 13), { text: "=[[tbl:t1]]!$A$1", caret: 16 });
  assert.equal(rewriteFormulaRefs("=Budget!A1:B2", (p) => ({ col: p.col, row: p.row + 1 })), "=Budget!A2:B3");

  // Line edits in a table rewrite formulas in other tables that refer to it.
  const refs = { A1: "=[[tbl:t1]]!B2+B2", A2: "=SUM([[tbl:t1]]!A1:A3)", A3: "=[[tbl:t9]]!B2", A4: "7" };
  assert.deepEqual(rewriteExternalRefs(refs, "t1", { kind: "insert", axis: "row", at: 1, count: 1 }), {
    A1: "=[[tbl:t1]]!B3+B2",
    A2: "=SUM([[tbl:t1]]!A1:A4)",
    A3: "=[[tbl:t9]]!B2",
    A4: "7",
  });
  assert.deepEqual(rewriteExternalRefs(refs, "t1", { kind: "insert", axis: "col", at: 0, count: 2 })?.A1, "=[[tbl:t1]]!D2+B2");
  assert.equal(rewriteExternalRefs(refs, "t1", { kind: "insert", axis: "row", at: 5, count: 1 }), null);
  assert.equal(rewriteExternalRefs(refs, "t5", { kind: "insert", axis: "row", at: 0, count: 1 }), null);
  const removed = rewriteExternalRefs(refs, "t1", { kind: "delete", axis: "row", start: 1, end: 1 });
  assert.equal(removed?.A1, "=#REF!+B2");
  assert.equal(removed?.A3, "=[[tbl:t9]]!B2");
  assert.equal(rewriteExternalRefs(refs, "t1", { kind: "delete", axis: "row", start: 0, end: 0 })?.A1, "=[[tbl:t1]]!B1+B2");
  // A sort moves single cells but keeps ranges in place.
  const sorted = rewriteExternalRefs(refs, "t1", { kind: "permute", axis: "row", order: [0, 2, 1], keepRanges: true });
  assert.equal(sorted?.A1, "=[[tbl:t1]]!B3+B2");
  assert.equal(sorted?.A2, "=SUM([[tbl:t1]]!A1:A3)");
  const moved = rewriteExternalRefs(refs, "t1", { kind: "permute", axis: "row", order: [0, 2, 1] });
  assert.equal(moved?.A2, "=SUM([[tbl:t1]]!A1:A2)");
  assert.equal(moved?.A1, "=[[tbl:t1]]!B3+B2");

  // A table's own edits move its own references, whether written plainly or with its id; other tables' stay.
  const own = { colWidths: [100, 100], rowHeights: [28, 28, 28], cells: { A1: "=B1+[[tbl:me]]!B2+[[tbl:other]]!B2", B2: "1" }, styles: {}, tableId: "me" };
  const grown = insertLines(own, "row", 0, 1);
  assert.deepEqual(grown.cells, { A2: "=B2+[[tbl:me]]!B3+[[tbl:other]]!B2", B3: "1" });
  assert.equal("tableId" in grown, false);
  const shrunk = deleteLines({ ...own, cells: { A3: "=[[tbl:me]]!B1+[[tbl:other]]!B1" } }, "row", 0, 0);
  assert.deepEqual(shrunk?.cells, { A2: "=#REF!+[[tbl:other]]!B1" });
  assert.deepEqual(insertLines({ ...own, tableId: undefined }, "row", 0, 1).cells.A2, "=B2+[[tbl:me]]!B2+[[tbl:other]]!B2");

  // Names: lowest free TableN, case-insensitive uniqueness.
  assert.equal(defaultTableName([]), "Table1");
  assert.equal(defaultTableName(["Table1", "table3", "Budget"]), "Table2");
  assert.equal(isNameTaken(["Budget"], " budget "), true);
  assert.equal(isNameTaken(["Budget"], "Costs"), false);

  // getCellDisplay rebuilds linking tables when the index changes, and others not.
  let version = 1;
  linkTableEnv(env, () => version);
  const linking = { A1: "=Budget!B2" };
  const plain = { A1: "1" };
  assert.equal(getCellDisplay(linking, 2, 2, "me")("A1"), "10");
  assert.equal(getCellDisplay(linking, 2, 2, "me"), getCellDisplay(linking, 2, 2, "me"));
  const before = getCellDisplay(linking, 2, 2, "me");
  const plainBefore = getCellDisplay(plain, 2, 2, "me");
  tables.t1.cells.B2 = "12";
  version++;
  assert.notEqual(getCellDisplay(linking, 2, 2, "me"), before);
  assert.equal(getCellDisplay(linking, 2, 2, "me")("A1"), "12");
  assert.equal(getCellDisplay(plain, 2, 2, "me"), plainBefore);
}

// Identity of tables saved without an id, and of copies
{
  const a = legacyTableId("page-1", "shape:abc");
  assert.equal(a, legacyTableId("page-1", "shape:abc"));
  assert.notEqual(a, legacyTableId("page-1", "shape:abd"));
  assert.notEqual(a, legacyTableId("page-2", "shape:abc"));
  assert.match(a, /^[A-Za-z0-9_-]+$/);
  assert.equal(createCellDisplay({ A1: `=[[tbl:${a}]]!A1` }, 2, 2, { byId: (id) => (id === a ? { cells: { A1: "9" }, cols: 1, rows: 1 } : null), byName: () => null, nameOf: () => null })("A1"), "9");

  // A copy's formulas that name its original follow the copy; other tables' stay.
  const cells = { A1: "=[[tbl:old]]!B1+[[tbl:other]]!B1", A2: "=B1", A3: '="[[tbl:old]]!A1"' };
  assert.deepEqual(retargetTableRefs(cells, new Map([["old", "new"]])), {
    A1: "=[[tbl:new]]!B1+[[tbl:other]]!B1",
    A2: "=B1",
    A3: '="[[tbl:old]]!A1"',
  });
  assert.equal(retargetTableRefs(cells, new Map([["zzz", "new"]])), cells);

  // Duplicating a page: new ids, unique names, links among the copied tables follow.
  const page = {
    document: {
      store: {
        "shape:1": { typeName: "shape", type: "table", props: { cells: { A1: "=[[tbl:t1]]!B1+[[tbl:other]]!B1" }, settings: { tableId: "t1", name: "Budget" } } },
        "shape:2": { typeName: "shape", type: "table", props: { cells: { A1: "=[[tbl:t1]]!B1" }, settings: { tableId: "t2", name: "Table1" } } },
        "shape:3": { typeName: "shape", type: "table", props: { cells: {}, settings: {} } },
        "shape:4": { typeName: "shape", type: "rich-text", props: {} },
      },
    },
  };
  let n = 0;
  const copy = freshenTableIdentities(page, ["Budget", "Table1"], () => `n${++n}`);
  const store = copy.document.store;
  assert.equal(store["shape:1"].props.settings.tableId, "n1");
  assert.equal(store["shape:2"].props.settings.tableId, "n2");
  assert.deepEqual([store["shape:1"].props.settings.name, store["shape:2"].props.settings.name], ["Table2", "Table3"]);
  assert.equal(store["shape:1"].props.cells.A1, "=[[tbl:n1]]!B1+[[tbl:other]]!B1");
  assert.equal(store["shape:2"].props.cells.A1, "=[[tbl:n1]]!B1");
  assert.deepEqual(store["shape:3"].props.settings, {});
  assert.equal(page.document.store["shape:1"].props.settings.tableId, "t1");
}

console.log("formula tests passed");
