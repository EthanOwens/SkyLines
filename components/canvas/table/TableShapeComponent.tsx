"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { HTMLContainer, stopEventPropagation, useEditor as useTldrawEditor, useIsEditing, useToasts } from "@tldraw/tldraw";
import { useAppStore, type TableDraft } from "@/stores/appStore";
import { copyFor, rememberCopy } from "@/lib/tables/clipSource";
import { blockFromTsv, buildCopyHtml, parseClipboardHtml, type ClipBlock } from "@/lib/tables/clipboard";
import { CELL_TYPES, cellDisplay, resolveCellType } from "@/lib/tables/cellType";
import { cellListId, findList } from "@/lib/tables/lists";
import { cellKey, cycleRefAt, usesVolatileFunctions } from "@/lib/tables/formula";
import { canPointAt, insertRef, isPointing, refLabel, setPointing } from "@/lib/tables/formulaEdit";
import { NUMBER_FORMATS } from "@/lib/tables/format";
import {
  MAX_COLUMNS,
  MAX_ROWS,
  TABLE_GUTTER_WIDTH,
  TABLE_HEADER_HEIGHT,
  getCellDisplay,
  parseTsv,
  span,
  toTsv,
  type Axis,
  type Pos,
  type Range,
} from "@/lib/tables/grid";
import {
  anchorStyle,
  applyStyle,
  clearRanges,
  deleteAtSelection,
  followCellLink,
  setCellComment,
  setCellLink,
  insertAtSelection,
  insertLine as insertLineAction,
  mergeSelection,
  pasteBlock as pasteClip,
  setBorders,
  setCellType,
  setCellValue,
  clearAllFilters,
  setFilterColumn,
  setLinesHidden,
  sortSelection,
  setNumberFormat,
  stepDecimals,
  toggleCheckboxes,
  toggleStyle,
  toggleWrap,
  unmergeSelection,
  takePendingNotice,
} from "@/lib/tables/actions";
import { mergeAt, mergeTarget, removeMergesIn, type Merge } from "@/lib/tables/merges";
import { useTableIndexVersion } from "@/lib/tables/index";
import { toDisplayFormula } from "@/lib/tables/tableRefs";
import { NOTE_COLOR_SLOTS, getNotePaletteSize, noteColorVar } from "@/lib/colors/noteColors";
import { cssColor, type CellColor, type CellStyle, type CellType } from "@/lib/tables/styles";
import { suppressReenterEditAfterEndingSession } from "../RichTextTool";
import type { TableShape } from "../TableShape";
import { AddLineButtons } from "./AddLineButtons";
import { FormulaSuggestions, useFormulaSuggest } from "./FormulaSuggestions";
import { FilterMenu } from "./FilterMenu";
import { cleanFilters, distinctValues, FIRST_FILTER_ROW } from "@/lib/tables/filter";
import { TableContextMenu, type TableMenuItem } from "./TableContextMenu";
import { parseRules } from "@/lib/tables/conditional";
import { TableGrid, gutterStyle } from "./TableGrid";
import { autoFitColumns, startDragSelect, startFill, startMove, startResize, type FillPreview, type MoveDrop } from "./gridDrag";
import { useTableSelection } from "./useTableSelection";

const NO_MERGES: Merge[] = [];
const NO_HIDDEN: number[] = [];

function styleShortcut(e: ReactKeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const key = e.key.toLowerCase();
  if (!e.shiftKey && key === "b") return "bold";
  if (!e.shiftKey && key === "i") return "italic";
  if (e.shiftKey && key === "x") return "strike";
  return null;
}

const isLinkShortcut = (e: ReactKeyboardEvent) => (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k";

export function TableShapeComponent({ shape }: { shape: TableShape }) {
  const editor = useTldrawEditor();
  const isEditing = useIsEditing(shape.id);
  const gridRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; header: string | null; items?: TableMenuItem[] } | null>(null);
  const [filterMenu, setFilterMenu] = useState<{ col: number; x: number; y: number } | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [moveDrop, setMoveDrop] = useState<MoveDrop | null>(null);
  const [fillPreview, setFillPreview] = useState<FillPreview | null>(null);
  const draft = useAppStore((s) => s.tableDraft);
  const editingCell = draft && draft.shapeId === shape.id ? draft : null;
  const suggest = useFormulaSuggest(editingCell?.value ?? null, editingCell?.caret ?? 0, editingCell?.from === "cell");
  // Set while Escape or a commit key is closing the input, so its blur doesn't commit again.
  const closingInputRef = useRef(false);

  const { colWidths, rowHeights, cells, styles } = shape.props;
  const cols = colWidths.length;
  const rows = rowHeights.length;
  const volatile = useMemo(() => usesVolatileFunctions(cells), [cells]);
  const [, setClock] = useState(0);
  // TODAY and NOW results need a re-render to refresh; only tick while the table uses them.
  useEffect(() => {
    if (!volatile) return;
    const id = setInterval(() => setClock((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [volatile]);
  // Re-render when another table (or a table name) changes, since formulas may read it.
  useTableIndexVersion();
  const displayCell = getCellDisplay(cells, cols, rows, shape.props.settings.tableId);
  const merges = shape.props.settings.merges ?? NO_MERGES;
  const hiddenRowList = shape.props.settings.hiddenRows ?? NO_HIDDEN;
  const hiddenColList = shape.props.settings.hiddenCols ?? NO_HIDDEN;
  const filteredRowList = shape.props.settings.filteredRows ?? NO_HIDDEN;
  const manualHiddenRows = useMemo(() => new Set(hiddenRowList), [hiddenRowList]);
  const hiddenRows = useMemo(() => new Set([...hiddenRowList, ...filteredRowList]), [hiddenRowList, filteredRowList]);
  const hiddenCols = useMemo(() => new Set(hiddenColList), [hiddenColList]);
  const { addToast } = useToasts();
  useEffect(() => {
    const onNotice = (e: Event) => {
      const { shapeId, title } = (e as CustomEvent<{ shapeId: string; title: string }>).detail;
      if (shapeId === shape.id) addToast({ title, severity: "warning" });
    };
    window.addEventListener("table-notice", onNotice);
    const pending = takePendingNotice(shape.id);
    if (pending) addToast({ title: pending, severity: "warning" });
    return () => window.removeEventListener("table-notice", onNotice);
  }, [addToast, shape.id]);
  const rules = useMemo(() => parseRules(shape.props.settings.conditional), [shape.props.settings.conditional]);

  const sel = useTableSelection(shape.id, cols, rows, isEditing, merges);
  const {
    clamp,
    selected,
    focused,
    range,
    multi,
    allRanges,
    inSelection,
    lineSelected,
    selectedIndices,
    setAnchor,
    setFocus,
    select,
    toggleLine,
  } = sel;

  function setDraft(next: Omit<TableDraft, "shapeId"> | null) {
    const state = useAppStore.getState();
    if (next) state.setTableDraft({ shapeId: shape.id, ...next });
    else if (state.tableDraft?.shapeId === shape.id) state.setTableDraft(null);
  }

  function patchDraft(patch: Partial<TableDraft>) {
    const current = useAppStore.getState().tableDraft;
    if (current?.shapeId !== shape.id) return;
    if ((Object.keys(patch) as (keyof TableDraft)[]).every((k) => current[k] === patch[k])) return;
    useAppStore.getState().setTableDraft({ ...current, ...patch });
  }

  // The input the draft is being typed in: the cell's own, or the ribbon's formula bar.
  function draftInput() {
    const from = useAppStore.getState().tableDraft?.from;
    return from === "bar" ? document.querySelector<HTMLInputElement>("[data-formula-bar-input]") : inputRef.current;
  }

  function focusDraftInput(caret: number) {
    requestAnimationFrame(() => {
      const input = draftInput();
      if (!input) return;
      input.focus();
      input.setSelectionRange(caret, caret);
    });
  }

  const hasInput = editingCell !== null;
  useEffect(() => {
    if (!isEditing) {
      setDraft(null);
      setMenu(null);
      setFilterMenu(null);
      return;
    }
    // A text box that was being edited can leave a destroyed Tiptap editor in the store.
    const { activeEditor, setActiveEditor } = useAppStore.getState();
    if (activeEditor?.isDestroyed) setActiveEditor(null);
    if (hasInput) return;
    // The Insert button or tldraw's container may take focus after the shape starts
    // editing, so focus again on the next frame.
    gridRef.current?.focus();
    const frame = requestAnimationFrame(() => {
      if (!inputRef.current) gridRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isEditing, hasInput]);

  useEffect(() => {
    if (!editingCell || editingCell.from === "bar") return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    // Date inputs have no text selection.
    if (input.type === "text") input.setSelectionRange(input.value.length, input.value.length);
    // Only when an edit starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingCell?.col, editingCell?.row]);

  // The cell one step away, leaving a merged cell by its far edge.
  function step(from: Pos, dx: number, dy: number): Pos {
    const m = mergeAt(merges, from.col, from.row);
    const col = dx > 0 ? (m?.c1 ?? from.col) + 1 : dx < 0 ? (m?.c0 ?? from.col) - 1 : from.col;
    const row = dy > 0 ? (m?.r1 ?? from.row) + 1 : dy < 0 ? (m?.r0 ?? from.row) - 1 : from.row;
    const target = { col, row };
    // Hidden lines are skipped; at the edge the cursor stays put.
    while (hiddenCols.has(target.col) && dx !== 0) target.col += dx;
    while (hiddenRows.has(target.row) && dy !== 0) target.row += dy;
    if (target.col < 0 || target.row < 0 || target.col >= cols || target.row >= rows) return from;
    return clamp(target);
  }

  function typeAt(pos: Pos): CellType {
    const { settings } = shape.props;
    return resolveCellType(styles[cellKey(pos.col, pos.row)], settings.columnTypes, settings.headerRow, pos.col, pos.row);
  }

  // Toggles the checkbox cells in `targets`, to the opposite of the first one's state.
  function toggleCheckboxCells(targets: Pos[]) {
    const boxes = targets.filter((p) => typeAt(p) === "checkbox");
    if (!boxes.length) return false;
    const keys = boxes.map((p) => cellKey(p.col, p.row));
    toggleCheckboxes(editor, shape.id, keys, displayCell(keys[0]));
    return true;
  }

  function startEdit(pos: Pos, initial?: string) {
    const type = typeAt(pos);
    if (type === "checkbox") return;
    closingInputRef.current = false;
    select(pos);
    const value = (type === "date" ? undefined : initial) ?? toDisplayFormula(cells[cellKey(pos.col, pos.row)] ?? "");
    setDraft({ ...pos, value, caret: value.length, from: "cell", pointed: null });
  }

  // Lists the options under the cell; picking one stores its text, Clear empties the cell.
  function openDropdown(pos: Pos) {
    const { settings } = shape.props;
    const list = findList(
      settings.lists,
      cellListId(styles[cellKey(pos.col, pos.row)], settings.columnTypes, settings.headerRow, pos.col, pos.row),
    );
    const rect = gridRef.current?.querySelector<HTMLElement>(`[data-cell="${cellKey(pos.col, pos.row)}"]`)?.getBoundingClientRect();
    if (!rect) return;
    const current = cells[cellKey(pos.col, pos.row)] ?? "";
    const items: TableMenuItem[] = [
      ...(list?.options ?? []).map((o) => ({
        label: o.value,
        swatch: o.color ? cssColor(o.color) : undefined,
        checked: o.value === current,
        run: () => setCellValue(editor, shape.id, pos, o.value),
      })),
      ...(list?.options.length ? [{ separator: true } as TableMenuItem] : []),
      { label: "Clear", run: () => setCellValue(editor, shape.id, pos, "") },
    ];
    setMenu({ x: rect.left, y: rect.bottom, header: null, items });
  }

  function openCellDialog(mode: "link" | "comment") {
    useAppStore.getState().setCellLinkRequest({ shapeId: shape.id, mode });
  }

  function finishEdit(move: Pos | null, save: boolean) {
    if (!editingCell || closingInputRef.current) return;
    closingInputRef.current = true;
    if (save) setCellValue(editor, shape.id, editingCell, editingCell.value);
    setDraft(null);
    if (move) select(move);
    gridRef.current?.focus();
  }

  // A palette slot or hex as "#rrggbb", since other apps can't read theme variables.
  function resolveHex(color: CellColor) {
    if (color.startsWith("#")) return color;
    const probe = document.createElement("span");
    probe.style.color = `var(--${color})`;
    document.body.appendChild(probe);
    const computed = getComputedStyle(probe).color;
    probe.remove();
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (!ctx) return "#000000";
    // The computed value can be oklch(), so paint it and read the pixel back as sRGB.
    ctx.fillStyle = computed;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  }

  // What a copy or cut of the selection puts on the clipboard: displayed values as TSV, the
  // formatted table as HTML, and the block the right-click Paste can reuse.
  function copiedData(cut: boolean) {
    const axis = multi?.axis;
    const rowAll = axis === "row" ? selectedIndices("row") : axis === "col" ? span(0, rows - 1) : span(range.r0, range.r1);
    const colAll = axis === "col" ? selectedIndices("col") : axis === "row" ? span(0, cols - 1) : span(range.c0, range.c1);
    const rowIdx = rowAll.filter((r) => !hiddenRows.has(r));
    const colIdx = colAll.filter((c) => !hiddenCols.has(c));
    if (!rowIdx.length || !colIdx.length) return { text: "", html: "" };
    const source = { origin: { col: colIdx[0], row: rowIdx[0] }, cut };
    const shown: Record<string, string> = {};
    const grid = rowIdx.map((r) =>
      colIdx.map((c) => {
        const key = cellKey(c, r);
        const raw = merges.length && mergeAt(merges, c, r) && !isMergeOrigin(c, r) ? "" : (cells[key] ?? "");
        const display = raw === "" ? "" : cellDisplay(raw, displayCell(key), styles[key], typeAt({ col: c, row: r }));
        if (display) shown[key] = display;
        return { raw, style: styles[key], display };
      }),
    );
    const text = toTsv(shown, rowIdx, colIdx, merges);
    const block: ClipBlock = { rows: grid.map((row) => row.map(({ raw, style }) => ({ raw, style }))), source, styled: true };
    rememberCopy(text, block);
    return { text, html: buildCopyHtml(grid, source, resolveHex) };
  }

  function isMergeOrigin(c: number, r: number) {
    const m = mergeAt(merges, c, r);
    return !!m && m.c0 === c && m.r0 === r;
  }

  function copyRange(e: React.ClipboardEvent, cut: boolean) {
    if (!isEditing || editingCell) return;
    e.preventDefault();
    e.stopPropagation();
    const { text, html } = copiedData(cut);
    e.clipboardData.setData("text/plain", text);
    e.clipboardData.setData("text/html", html);
    if (cut) clearRanges(editor, shape.id, allRanges, true);
  }

  async function copyFromMenu(cut: boolean) {
    const { writeHtml, writeText } = await import("@tauri-apps/plugin-clipboard-manager");
    const { text, html } = copiedData(cut);
    // Plain text keeps Copy and Cut working if the HTML write is refused.
    await writeHtml(html, text).catch(() => writeText(text));
    if (cut) clearRanges(editor, shape.id, allRanges, true);
  }

  function applyPaste(block: ClipBlock | null, origin: Pos) {
    if (!block) return;
    const pasted = pasteClip(editor, shape.id, block, origin);
    if (!pasted) return;
    setAnchor(origin);
    setFocus({ col: pasted.c1, row: pasted.r1 });
  }

  // The plugin can't read HTML, so this pastes the last in-app copy when the clipboard text
  // still matches it (keeping formulas and styles) and otherwise plain text.
  async function pasteFromMenu() {
    const { readText } = await import("@tauri-apps/plugin-clipboard-manager");
    const text = await readText();
    if (!text) return;
    applyPaste(copyFor(text) ?? blockFromTsv(parseTsv(text)), selected);
  }

  function pasteEvent(e: React.ClipboardEvent<HTMLDivElement>) {
    if (!isEditing || editingCell) return;
    e.stopPropagation();
    const html = e.clipboardData.getData("text/html");
    const text = e.clipboardData.getData("text/plain");
    const block = (html && parseClipboardHtml(html)) || (text ? blockFromTsv(parseTsv(text)) : null);
    if (!block) return;
    e.preventDefault();
    // Tests dispatch the event on a cell; a real paste targets the focused grid, so use the selection.
    const targetCell = (e.target as HTMLElement).closest<HTMLElement>("[data-cell]");
    const origin = targetCell
      ? { col: Number(targetCell.dataset.col), row: Number(targetCell.dataset.row) }
      : selected;
    applyPaste(block, origin);
  }

  function beginMove(e: React.PointerEvent, handle: HTMLElement, axis: Axis) {
    startMove({
      editor,
      shapeId: shape.id,
      e,
      handle,
      axis,
      start: axis === "col" ? range.c0 : range.r0,
      end: axis === "col" ? range.c1 : range.r1,
      setMoveDrop,
      onMoved: (to, last) => {
        if (axis === "col") {
          setAnchor({ col: to, row: 0 });
          setFocus({ col: last, row: rows - 1 });
        } else {
          setAnchor({ col: 0, row: to });
          setFocus({ col: cols - 1, row: last });
        }
      },
    });
  }

  // While a formula is being composed, a click or drag on cells types their reference instead of
  // selecting. Returns true when the press was used up that way.
  function pointAt(e: React.PointerEvent<HTMLElement>, cell: HTMLElement | null, header: HTMLElement | null) {
    const current = useAppStore.getState().tableDraft;
    if (e.button !== 0 || !current || current.shapeId !== shape.id || !gridRef.current) return false;
    if ((e.target as HTMLElement).closest("input")) return false;
    // The draft's caret can lag the input: selection events arrive late, and a suggestion pick
    // only fixes the caret on the next frame. The input itself is the truth once it shows the draft.
    const live = draftInput();
    const caret = live && live.value === current.value ? (live.selectionStart ?? current.caret) : current.caret;
    if (!canPointAt(current.value, caret, current.pointed)) return false;
    patchDraft({ caret });
    e.preventDefault();
    if (!cell) return !!header;
    setPointing(true);
    const from = { col: Number(cell.dataset.col), row: Number(cell.dataset.row) };
    const point = (to: Pos) => {
      const latestDraft = useAppStore.getState().tableDraft;
      if (!latestDraft || latestDraft.shapeId !== shape.id) return;
      const next = insertRef(latestDraft.value, latestDraft.caret, refLabel(from, to), latestDraft.pointed);
      patchDraft({ value: next.text, caret: next.caret, pointed: next.span });
      focusDraftInput(next.caret);
    };
    point(from);
    dragCleanupRef.current?.();
    dragCleanupRef.current = startDragSelect(from, gridRef.current, point, () => {
      dragCleanupRef.current = null;
      setPointing(false);
    });
    return true;
  }

  function beginFill(source: Range) {
    if (!gridRef.current) return;
    dragCleanupRef.current?.();
    const stop = startFill({
      editor,
      shapeId: shape.id,
      grid: gridRef.current,
      source,
      setPreview: setFillPreview,
      onFilled: (filled) => {
        setAnchor({ col: filled.c0, row: filled.r0 });
        setFocus({ col: filled.c1, row: filled.r1 });
      },
    });
    dragCleanupRef.current = stop;
  }

  // Fits the column, or every selected column when it is one of them.
  function autoFit(col: number) {
    if (!isEditing || !gridRef.current) return;
    const selectedCols = selectedIndices("col");
    autoFitColumns(editor, shape.id, selectedCols.includes(col) ? selectedCols : [col], gridRef.current);
  }

  // The handle sits on the last visible cell of a single selected range, and not while a cell is open for editing.
  function fillHandlePos() {
    if (!isEditing || editingCell || multi) return null;
    const lastVisible = (from: number, to: number, hidden: ReadonlySet<number>) => {
      for (let i = to; i >= from; i--) if (!hidden.has(i)) return i;
      return null;
    };
    const c = lastVisible(range.c0, range.c1, hiddenCols);
    const r = lastVisible(range.r0, range.r1, hiddenRows);
    if (c === null || r === null) return null;
    const edge = (sizes: number[], hidden: ReadonlySet<number>, to: number) =>
      sizes.reduce((acc, size, i) => (i <= to && !hidden.has(i) ? acc + size : acc), 0);
    return {
      left: TABLE_GUTTER_WIDTH + edge(colWidths, hiddenCols, c),
      top: TABLE_HEADER_HEIGHT + edge(rowHeights, hiddenRows, r),
    };
  }

  // Stopping the capture-phase event keeps it from tldraw but also from descendants'
  // React handlers, so cell, header and resize clicks are resolved here from the target.
  function onGridPointerDown(e: React.PointerEvent<HTMLElement>) {
    const target = e.target as HTMLElement;
    const handle = target.closest<HTMLElement>("[data-resize]");
    const header = target.closest<HTMLElement>("[data-header]");
    const cell = target.closest<HTMLElement>("[data-cell]");
    if (!isEditing) {
      // A single press starts editing, except while a drawing tool is active.
      const tool = editor.getCurrentToolId();
      if (e.button !== 0 || (tool !== "select" && tool !== "rich-text") || !(header || cell)) return;
      e.stopPropagation();
      editor.select(shape.id);
      editor.setEditingShape(shape.id);
    } else {
      e.stopPropagation();
      if (handle && e.button === 0) {
        startResize(editor, shape.id, e, handle);
        return;
      }
      if (target.closest("[data-fill-handle]") && e.button === 0) {
        beginFill(range);
        return;
      }
    }
    const marker = target.closest<HTMLElement>("[data-unhide]");
    if (marker) {
      if (e.button !== 0) return;
      const axis = marker.dataset.unhide as Axis;
      const from = Number(marker.dataset.from);
      const to = Number(marker.dataset.to);
      setLinesHidden(editor, shape.id, axis, span(from, to), false);
      gridRef.current?.focus();
      return;
    }
    const filterButton = target.closest<HTMLElement>("[data-filter-button]");
    if (filterButton && cell && e.button === 0) {
      const col = Number(filterButton.dataset.filterButton);
      select({ col, row: 0 });
      gridRef.current?.focus();
      const rect = cell.getBoundingClientRect();
      setFilterMenu({ col, x: rect.left, y: rect.bottom });
      return;
    }
    if (pointAt(e, cell, header)) return;
    if (header) {
      const kind = header.dataset.header;
      const index = Number(header.dataset.index);
      if (e.button === 2) {
        // Right-clicking a header selects that line unless it is already inside the selection.
        if (kind === "col" && !lineSelected("col", index)) {
          setAnchor({ col: index, row: 0 });
          setFocus({ col: index, row: rows - 1 });
        } else if (kind === "row" && !lineSelected("row", index)) {
          setAnchor({ col: 0, row: index });
          setFocus({ col: cols - 1, row: index });
        }
        return;
      }
      if (e.button !== 0) return;
      const toggleModifier = /Mac/i.test(navigator.platform) ? e.metaKey : e.ctrlKey;
      if (toggleModifier && (kind === "col" || kind === "row")) {
        toggleLine(kind, index);
        gridRef.current?.focus();
        return;
      }
      if (kind === "all") {
        setAnchor({ col: 0, row: 0 });
        setFocus({ col: cols - 1, row: rows - 1 });
      } else if (kind === "col") {
        const wasSelected =
          isEditing && !multi && range.r0 === 0 && range.r1 === rows - 1 && index >= range.c0 && index <= range.c1;
        if (wasSelected && !e.shiftKey) {
          beginMove(e, header, "col");
          return;
        }
        setAnchor({ col: e.shiftKey ? selected.col : index, row: 0 });
        setFocus({ col: index, row: rows - 1 });
      } else {
        const wasSelected =
          isEditing && !multi && range.c0 === 0 && range.c1 === cols - 1 && index >= range.r0 && index <= range.r1;
        if (wasSelected && !e.shiftKey) {
          beginMove(e, header, "row");
          return;
        }
        setAnchor({ col: 0, row: e.shiftKey ? selected.row : index });
        setFocus({ col: cols - 1, row: index });
      }
      gridRef.current?.focus();
      return;
    }
    if (!cell) return;
    const pos = { col: Number(cell.dataset.col), row: Number(cell.dataset.row) };
    if (target.closest("[data-dropdown-chevron]") && e.button === 0) {
      select(pos);
      gridRef.current?.focus();
      openDropdown(pos);
      return;
    }
    if (target.closest("[data-checkbox]")) {
      if (e.button === 0 && !e.shiftKey) {
        select(pos);
        gridRef.current?.focus();
        toggleCheckboxCells([pos]);
        return;
      }
    } else if (target.closest("input")) {
      return;
    }
    const followModifier = /Mac/i.test(navigator.platform) ? e.metaKey : e.ctrlKey;
    if (e.button === 0 && followModifier && styles[cellKey(pos.col, pos.row)]?.link) {
      select(pos);
      gridRef.current?.focus();
      void followCellLink(styles[cellKey(pos.col, pos.row)].link);
      return;
    }
    if (e.button === 2 && inSelection(pos)) return;
    select(pos, e.button === 0 && e.shiftKey);
    gridRef.current?.focus();
    if (e.button === 0 && gridRef.current) {
      dragCleanupRef.current?.();
      dragCleanupRef.current = startDragSelect(pos, gridRef.current, setFocus, () => {
        dragCleanupRef.current = null;
      });
    }
  }

  useEffect(() => () => dragCleanupRef.current?.(), []);

  function onInputKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (!editingCell) return;
    if (suggest.found && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      suggest.move(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Tab" && suggest.found) {
      e.preventDefault();
      pickSuggestion();
    } else if (e.key === "Enter") {
      e.preventDefault();
      finishEdit(step(editingCell, 0, 1), true);
    } else if (e.key === "Tab") {
      e.preventDefault();
      finishEdit(step(editingCell, e.shiftKey ? -1 : 1, 0), true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      finishEdit(null, false);
    } else if (e.key === "F4") {
      const input = e.currentTarget;
      const cycled = cycleRefAt(input.value, input.selectionStart ?? input.value.length);
      e.preventDefault();
      if (!cycled) return;
      patchDraft({ value: cycled.text, caret: cycled.caret, pointed: null });
      requestAnimationFrame(() => input.setSelectionRange(cycled.caret, cycled.caret));
    }
  }

  function pickSuggestion(name?: string) {
    if (!editingCell) return;
    const next = suggest.apply(editingCell.value, name);
    if (!next) return;
    patchDraft({ value: next.text, caret: next.caret, pointed: null });
    focusDraftInput(next.caret);
  }

  function onGridKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (!isEditing || editingCell) return;
    // Let undo, redo and other shortcuts through; Escape ends the shape's edit session.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      setAnchor({ col: 0, row: 0 });
      setFocus({ col: cols - 1, row: rows - 1 });
      e.preventDefault();
      return;
    }
    const shortcut = styleShortcut(e);
    if (shortcut) {
      toggleStyle(editor, shape.id, shortcut);
      e.preventDefault();
      return;
    }
    if (isLinkShortcut(e)) {
      openCellDialog("link");
      e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.key === "Escape") return;
    const moves: Record<string, Pos> = {
      ArrowUp: { col: 0, row: -1 },
      ArrowDown: { col: 0, row: 1 },
      ArrowLeft: { col: -1, row: 0 },
      ArrowRight: { col: 1, row: 0 },
    };
    const move = e.altKey ? undefined : moves[e.key];
    if (move) {
      select(step(e.shiftKey ? focused : selected, move.col, move.row), e.shiftKey);
    } else if (e.altKey && e.key === "ArrowDown" && typeAt(selected) === "dropdown") {
      openDropdown(selected);
    } else if (e.key === "Enter" && typeAt(selected) === "dropdown") {
      openDropdown(selected);
    } else if (e.key === "Enter" || e.key === "F2") {
      startEdit(selected);
    } else if (e.key === "Tab") {
      select(step(selected, e.shiftKey ? -1 : 1, 0));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      clearRanges(editor, shape.id, allRanges);
    } else if (e.key === " " && typeAt(selected) === "checkbox") {
      const targets = allRanges.flatMap((r) =>
        span(r.r0, r.r1).flatMap((row) => span(r.c0, r.c1).map((col) => ({ col, row }))),
      );
      toggleCheckboxCells(targets.length > 500 ? [selected] : targets);
    } else if (e.key.length === 1) {
      startEdit(selected, e.key);
    } else {
      return;
    }
    e.preventDefault();
  }

  // The cells get these through refs so they stay stable and memoized cells skip re-rendering.
  const latest = useRef({ startEdit, onInputKeyDown, finishEdit, patchDraft });
  useLayoutEffect(() => {
    latest.current = { startEdit, onInputKeyDown, finishEdit, patchDraft };
  });
  const cellHandlers = useMemo(
    () => ({
      onStartEdit: (col: number, row: number) => latest.current.startEdit({ col, row }),
      onEditChange: (value: string, caret: number) => latest.current.patchDraft({ value, caret, pointed: null }),
      // Pointing moves the caret itself; its own value update must not be read back as the caret.
      onEditSelect: (caret: number) => {
        if (!isPointing()) latest.current.patchDraft({ caret });
      },
      onEditKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => latest.current.onInputKeyDown(e),
      onEditBlur: (e: React.FocusEvent<HTMLInputElement>) => {
        // Pointing at cells and clicking the formula bar keep the edit going.
        if (isPointing() || (e.relatedTarget as HTMLElement | null)?.closest?.("[data-formula-bar]")) return;
        latest.current.finishEdit(null, true);
      },
    }),
    [],
  );

  const closeMenu = useCallback(() => setMenu(null), []);
  const closeFilterMenu = useCallback(() => setFilterMenu(null), []);
  const filterChoices = useMemo(
    () => (filterMenu ? distinctValues((r) => displayCell(cellKey(filterMenu.col, r)), FIRST_FILTER_ROW, rows - 1) : null),
    // displayCell is recreated per render but keyed on cells.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterMenu?.col, cells, rows],
  );
  function runMenuItem(run: () => void) {
    setMenu(null);
    run();
    gridRef.current?.focus();
  }

  const interactive = isEditing ? stopEventPropagation : undefined;
  const rowCount = selectedIndices("row").length;
  const colCount = selectedIndices("col").length;
  const headerKind = menu?.header;
  const showRows = headerKind !== "col";
  const showCols = headerKind !== "row";
  const anchorType = typeAt(selected);
  const cellTypeMenu: TableMenuItem = {
    label: "Cell type",
    children: CELL_TYPES.map((t) => ({
      label: t.label,
      checked: anchorType === t.id,
      run: () =>
        t.id === "dropdown"
          ? useAppStore.getState().setDropdownRequest({ shapeId: shape.id, mode: "apply" })
          : setCellType(editor, shape.id, t.id),
    })),
  };
  const lineMenu = [
    {
      label: "Insert",
      children: [
        ...(showRows
          ? [
              {
                label: "Row above",
                run: () => insertAtSelection(editor, shape.id, "row", false),
                disabled: rows >= MAX_ROWS,
              },
              {
                label: "Row below",
                run: () => insertAtSelection(editor, shape.id, "row", true),
                disabled: rows >= MAX_ROWS,
              },
            ]
          : []),
        ...(showCols
          ? [
              {
                label: "Column left",
                run: () => insertAtSelection(editor, shape.id, "col", false),
                disabled: cols >= MAX_COLUMNS,
              },
              {
                label: "Column right",
                run: () => insertAtSelection(editor, shape.id, "col", true),
                disabled: cols >= MAX_COLUMNS,
              },
            ]
          : []),
      ],
    },
    {
      label: "Delete",
      children: [
        ...(showRows
          ? [
              {
                label: rowCount > 1 ? "Rows" : "Row",
                run: () => deleteAtSelection(editor, shape.id, "row"),
                disabled: rowCount >= rows,
              },
            ]
          : []),
        ...(showCols
          ? [
              {
                label: colCount > 1 ? "Columns" : "Column",
                run: () => deleteAtSelection(editor, shape.id, "col"),
                disabled: colCount >= cols,
              },
            ]
          : []),
      ],
    },
    { label: "Clear", run: () => clearRanges(editor, shape.id, allRanges) },
    ...(showRows
      ? [
          {
            label: rowCount > 1 ? "Hide rows" : "Hide row",
            run: () => setLinesHidden(editor, shape.id, "row", selectedIndices("row"), true),
          },
        ]
      : []),
    ...(showCols
      ? [
          {
            label: colCount > 1 ? "Hide columns" : "Hide column",
            run: () => setLinesHidden(editor, shape.id, "col", selectedIndices("col"), true),
          },
        ]
      : []),
    ...(showCols
      ? [
          {
            label: "Sort",
            children: [
              { label: "Sort ascending", run: () => sortSelection(editor, shape.id, "asc") },
              { label: "Sort descending", run: () => sortSelection(editor, shape.id, "desc") },
            ],
          },
        ]
      : []),
    cellTypeMenu,
    ...(anchorType === "dropdown"
      ? [
          {
            label: "Edit list...",
            run: () => useAppStore.getState().setDropdownRequest({ shapeId: shape.id, mode: "edit" }),
          },
        ]
      : []),
  ];
  const anchor = anchorStyle(editor, shape.id);
  const colorItems = (field: "fill" | "color"): TableMenuItem[] => [
    { label: "None", checked: !anchor[field], run: () => applyStyle(editor, shape.id, { [field]: undefined }) },
    ...NOTE_COLOR_SLOTS.slice(0, getNotePaletteSize()).map((slot, i) => ({
      label: `Color ${i + 1}`,
      swatch: noteColorVar(slot),
      checked: anchor[field] === slot,
      run: () => applyStyle(editor, shape.id, { [field]: slot satisfies CellColor }),
    })),
  ];
  const alignItem = (label: string, field: "hAlign" | "vAlign", value: NonNullable<CellStyle[typeof field]>) => ({
    label,
    checked: anchor[field] === value,
    run: () => applyStyle(editor, shape.id, { [field]: anchor[field] === value ? undefined : value }),
  });
  const canMerge = mergeTarget(merges, range) !== null;
  const canUnmerge = removeMergesIn(merges, allRanges).length !== merges.length;
  const formatMenu: TableMenuItem = {
    label: "Format",
    children: [
      { label: "Merge cells", disabled: !canMerge, run: () => mergeSelection(editor, shape.id) },
      { label: "Unmerge cells", disabled: !canUnmerge, run: () => unmergeSelection(editor, shape.id) },
      { separator: true },
      { label: "Bold", checked: !!anchor.bold, run: () => toggleStyle(editor, shape.id, "bold") },
      { label: "Italic", checked: !!anchor.italic, run: () => toggleStyle(editor, shape.id, "italic") },
      { label: "Strikethrough", checked: !!anchor.strike, run: () => toggleStyle(editor, shape.id, "strike") },
      { label: "Wrap text", checked: !!anchor.wrap, run: () => toggleWrap(editor, shape.id) },
      {
        label: "Number format",
        children: [
          ...NUMBER_FORMATS.map((f) => ({
            label: f.label,
            checked: (anchor.numFmt ?? "general") === f.id,
            run: () => setNumberFormat(editor, shape.id, f.id),
          })),
          { separator: true } as TableMenuItem,
          { label: "Increase decimals", run: () => stepDecimals(editor, shape.id, 1) },
          { label: "Decrease decimals", run: () => stepDecimals(editor, shape.id, -1) },
        ],
      },
      {
        label: "Borders",
        children: [
          { label: "All", run: () => setBorders(editor, shape.id, "all") },
          { label: "Outside", run: () => setBorders(editor, shape.id, "outside") },
          { label: "Thick outside", run: () => setBorders(editor, shape.id, "thick-outside") },
          { label: "None", run: () => setBorders(editor, shape.id, "none") },
        ],
      },
      { label: "Fill", children: colorItems("fill") },
      { label: "Text color", children: colorItems("color") },
      {
        label: "Align",
        children: [
          alignItem("Left", "hAlign", "left"),
          alignItem("Center", "hAlign", "center"),
          alignItem("Right", "hAlign", "right"),
          { separator: true },
          alignItem("Top", "vAlign", "top"),
          alignItem("Middle", "vAlign", "middle"),
          alignItem("Bottom", "vAlign", "bottom"),
        ],
      },
    ],
  };
  const hasComment = !!anchor.comment;
  const linkMenu: TableMenuItem[] = [
    { label: "Link", run: () => openCellDialog("link") },
    ...(anchor.link ? [{ label: "Remove link", run: () => setCellLink(editor, shape.id, undefined) }] : []),
    {
      label: "Comment",
      children: [
        { label: hasComment ? "Edit comment" : "Add comment", run: () => openCellDialog("comment") },
        { label: "Delete comment", disabled: !hasComment, run: () => setCellComment(editor, shape.id, undefined) },
      ],
    },
  ];
  const menuItems: TableMenuItem[] =
    headerKind && headerKind !== "all"
      ? lineMenu
      : [
          ...lineMenu,
          { separator: true },
          formatMenu,
          ...linkMenu,
          { separator: true },
          { label: "Cut", run: () => void copyFromMenu(true) },
          { label: "Copy", run: () => void copyFromMenu(false) },
          { label: "Paste", run: () => void pasteFromMenu() },
        ];

  return (
    <HTMLContainer id={shape.id}>
      <div
        ref={gridRef}
        data-table-grid={shape.id}
        tabIndex={-1}
        onKeyDown={(e) => {
          onGridKeyDown(e);
          const isSelectAll = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a";
          const passesToTldraw =
            !editingCell && !isSelectAll && !styleShortcut(e) && !isLinkShortcut(e) && (e.ctrlKey || e.metaKey || e.key === "Escape");
          if (isEditing && !passesToTldraw) e.stopPropagation();
        }}
        onKeyUp={isEditing ? (e) => e.stopPropagation() : undefined}
        onMouseDownCapture={(e) => {
          if (isPointing()) e.preventDefault();
        }}
        onCopy={(e) => copyRange(e, false)}
        onCut={(e) => copyRange(e, true)}
        onPaste={pasteEvent}
        onContextMenu={(e) => {
          if (!isEditing || !(e.target as HTMLElement).closest("[data-cell], [data-header]")) return;
          e.preventDefault();
          e.stopPropagation();
          const header = (e.target as HTMLElement).closest<HTMLElement>("[data-header]")?.dataset.header ?? null;
          setMenu({ x: e.clientX, y: e.clientY, header });
        }}
        style={{
          width: shape.props.w,
          height: shape.props.h,
          display: "grid",
          gridTemplateColumns: `${TABLE_GUTTER_WIDTH}px ${colWidths.filter((_, c) => !hiddenCols.has(c)).map((w) => `${w}px`).join(" ")}`,
          gridTemplateRows: `${TABLE_HEADER_HEIGHT}px ${rowHeights.filter((_, r) => !hiddenRows.has(r)).map((h) => `${h}px`).join(" ")}`,
          pointerEvents: "all",
          position: "relative",
          background: "var(--background)",
          color: "var(--foreground)",
          border: isEditing ? "1px solid var(--ring)" : "1px solid var(--border)",
          boxSizing: "border-box",
          outline: "none",
          fontSize: 13,
          overflow: "hidden",
          userSelect: "none",
        }}
      >
        {/* Outside the capture wrapper, so tldraw sees the press and drags the shape. */}
        <div
          title="Drag to move table"
          onPointerDown={(e) => {
            if (isEditing && e.button === 0) {
              editor.setEditingShape(null);
              suppressReenterEditAfterEndingSession();
            }
          }}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 7,
            zIndex: 2,
            cursor: "grab",
            background: isEditing ? "var(--ring)" : "color-mix(in srgb, var(--muted-foreground) 25%, transparent)",
            opacity: isEditing ? 0.6 : 1,
          }}
        />
        <div data-header="all" style={gutterStyle} />
        <TableGrid
          colWidths={colWidths}
          rowHeights={rowHeights}
          isEditing={isEditing}
          displayCell={displayCell}
          cells={cells}
          rules={rules}
          styles={styles}
          settings={shape.props.settings}
          merges={merges}
          hiddenRows={hiddenRows}
          manualHiddenRows={manualHiddenRows}
          hiddenCols={hiddenCols}
          selected={selected}
          inSelection={inSelection}
          editingCell={editingCell}
          inputRef={inputRef}
          fillHandle={fillHandlePos()}
          onAutoFit={autoFit}
          onPointerDownCapture={onGridPointerDown}
          onTouchEndCapture={interactive}
          {...cellHandlers}
        />
        {fillPreview && (
          <div
            data-fill-preview=""
            style={{
              position: "absolute",
              zIndex: 3,
              pointerEvents: "none",
              boxSizing: "border-box",
              border: "2px dashed var(--ring)",
              ...fillPreview,
            }}
          />
        )}
        {moveDrop && (
          <div
            style={{
              position: "absolute",
              background: "var(--ring)",
              zIndex: 3,
              pointerEvents: "none",
              ...(moveDrop.axis === "col"
                ? { left: TABLE_GUTTER_WIDTH + moveDrop.px - 1, top: 0, width: 2, height: "100%" }
                : { top: TABLE_HEADER_HEIGHT + moveDrop.px - 1, left: 0, height: 2, width: "100%" }),
            }}
          />
        )}
      </div>
      <AddLineButtons
        w={shape.props.w}
        h={shape.props.h}
        cols={cols}
        rows={rows}
        onAdd={(axis) => insertLineAction(editor, shape.id, axis, "end")}
      />
      <FormulaSuggestions
        found={suggest.found}
        active={suggest.active}
        anchor={editingCell?.from === "cell" ? inputRef.current : null}
        onPick={pickSuggestion}
      />
      {filterMenu && filterChoices && (
        <FilterMenu
          position={filterMenu}
          col={filterMenu.col}
          values={filterChoices.values}
          blanks={filterChoices.blanks}
          current={cleanFilters(shape.props.settings.filters)[String(filterMenu.col)]}
          onApply={(filter) => {
            setFilterColumn(editor, shape.id, filterMenu.col, filter);
            closeFilterMenu();
            gridRef.current?.focus();
          }}
          onClearAll={() => {
            clearAllFilters(editor, shape.id);
            closeFilterMenu();
            gridRef.current?.focus();
          }}
          onClose={closeFilterMenu}
        />
      )}
      {menu && <TableContextMenu position={menu} items={menu.items ?? menuItems} onClose={closeMenu} onRun={runMenuItem} />}
    </HTMLContainer>
  );
}
