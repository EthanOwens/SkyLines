"use client";

// A spreadsheet-style tldraw box shape. Cells hold the typed text (a leading "="
// marks a formula) keyed by address such as "A1". The grid is pointer-events:
// none until the shape is being edited, so tldraw selects and drags the whole
// shape; while editing, cells take pointer and key events instead.

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  BaseBoxShapeUtil,
  createShapePropsMigrationSequence,
  HTMLContainer,
  T,
  stopEventPropagation,
  useEditor as useTldrawEditor,
  useIsEditing,
  type RecordProps,
  type TLBaseShape,
} from "@tldraw/tldraw";
import { useAppStore } from "@/stores/appStore";
import { suppressReenterEditAfterEndingSession } from "./RichTextTool";

export const TABLE_GUTTER_WIDTH = 36;
export const TABLE_HEADER_HEIGHT = 24;
const DEFAULT_COLUMNS = 4;
const DEFAULT_ROWS = 5;
const DEFAULT_COL_WIDTH = 100;
const DEFAULT_ROW_HEIGHT = 28;

export type TableShapeProps = {
  // Total size including the gutters.
  w: number;
  h: number;
  colWidths: number[];
  rowHeights: number[];
  cells: Record<string, string>;
};

declare module "@tldraw/tlschema" {
  interface TLGlobalShapePropsMap {
    table: TableShapeProps;
  }
}

export type TableShape = TLBaseShape<"table", TableShapeProps>;

export const tableShapeMigrations = createShapePropsMigrationSequence({ sequence: [] });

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

function sum(values: number[]) {
  return values.reduce((a, b) => a + b, 0);
}

export class TableShapeUtil extends BaseBoxShapeUtil<TableShape> {
  static override type = "table" as const;

  static override props: RecordProps<TableShape> = {
    w: T.number,
    h: T.number,
    colWidths: T.arrayOf(T.number),
    rowHeights: T.arrayOf(T.number),
    cells: T.dict(T.string, T.string),
  };

  static override migrations = tableShapeMigrations;

  override canEdit() {
    return true;
  }

  override getDefaultProps(): TableShape["props"] {
    const colWidths = Array<number>(DEFAULT_COLUMNS).fill(DEFAULT_COL_WIDTH);
    const rowHeights = Array<number>(DEFAULT_ROWS).fill(DEFAULT_ROW_HEIGHT);
    return {
      w: TABLE_GUTTER_WIDTH + sum(colWidths),
      h: TABLE_HEADER_HEIGHT + sum(rowHeights),
      colWidths,
      rowHeights,
      cells: {},
    };
  }

  component(shape: TableShape) {
    return <TableShapeComponent shape={shape} />;
  }

  indicator(shape: TableShape) {
    return <rect width={shape.props.w} height={shape.props.h} />;
  }
}

type Pos = { col: number; row: number };

const gutterStyle: React.CSSProperties = {
  background: "var(--muted)",
  color: "var(--muted-foreground)",
  fontSize: 11,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  borderRight: "1px solid var(--border)",
  borderBottom: "1px solid var(--border)",
  userSelect: "none",
  boxSizing: "border-box",
};

function TableShapeComponent({ shape }: { shape: TableShape }) {
  const editor = useTldrawEditor();
  const isEditing = useIsEditing(shape.id);
  const gridRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<Pos>({ col: 0, row: 0 });
  const [editingCell, setEditingCell] = useState<(Pos & { value: string }) | null>(null);
  // Set while Escape or a commit key is closing the input, so its blur doesn't commit again.
  const closingInputRef = useRef(false);

  const { colWidths, rowHeights, cells } = shape.props;
  const cols = colWidths.length;
  const rows = rowHeights.length;

  const hasInput = editingCell !== null;
  useEffect(() => {
    if (!isEditing) {
      setEditingCell(null);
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
    if (!editingCell) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    // Only when an edit starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingCell?.col, editingCell?.row]);

  function startEdit(pos: Pos, initial?: string) {
    closingInputRef.current = false;
    setSelected(pos);
    setEditingCell({ ...pos, value: initial ?? cells[cellKey(pos.col, pos.row)] ?? "" });
  }

  function commit(edit: Pos & { value: string }) {
    const latest = editor.getShape<TableShape>(shape.id);
    if (!latest) return;
    const key = cellKey(edit.col, edit.row);
    const previous = latest.props.cells[key] ?? "";
    if (previous === edit.value) return;
    const next = { ...latest.props.cells };
    if (edit.value === "") delete next[key];
    else next[key] = edit.value;
    editor.markHistoryStoppingPoint("edit table cell");
    editor.updateShape<TableShape>({ id: shape.id, type: "table", props: { cells: next } });
  }

  function finishEdit(move: Pos | null, save: boolean) {
    if (!editingCell || closingInputRef.current) return;
    closingInputRef.current = true;
    if (save) commit(editingCell);
    setEditingCell(null);
    if (move) setSelected(move);
    gridRef.current?.focus();
  }

  function clamp(pos: Pos): Pos {
    return {
      col: Math.max(0, Math.min(cols - 1, pos.col)),
      row: Math.max(0, Math.min(rows - 1, pos.row)),
    };
  }

  function onInputKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (!editingCell) return;
    if (e.key === "Enter") {
      e.preventDefault();
      finishEdit(clamp({ col: editingCell.col, row: editingCell.row + 1 }), true);
    } else if (e.key === "Tab") {
      e.preventDefault();
      const dx = e.shiftKey ? -1 : 1;
      finishEdit(clamp({ col: editingCell.col + dx, row: editingCell.row }), true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      finishEdit(null, false);
    }
  }

  function onGridKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (!isEditing || editingCell) return;
    // Let undo, redo and other shortcuts through; Escape ends the shape's edit session.
    if (e.ctrlKey || e.metaKey || e.key === "Escape") return;
    const moves: Record<string, Pos> = {
      ArrowUp: { col: 0, row: -1 },
      ArrowDown: { col: 0, row: 1 },
      ArrowLeft: { col: -1, row: 0 },
      ArrowRight: { col: 1, row: 0 },
    };
    const move = moves[e.key];
    if (move) {
      setSelected(clamp({ col: selected.col + move.col, row: selected.row + move.row }));
    } else if (e.key === "Enter" || e.key === "F2") {
      startEdit(selected);
    } else if (e.key === "Tab") {
      setSelected(clamp({ col: selected.col + (e.shiftKey ? -1 : 1), row: selected.row }));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      commit({ ...selected, value: "" });
    } else if (e.key.length === 1) {
      startEdit(selected, e.key);
    } else {
      return;
    }
    e.preventDefault();
  }

  const interactive = isEditing ? stopEventPropagation : undefined;

  return (
    <HTMLContainer id={shape.id}>
      <div
        ref={gridRef}
        tabIndex={-1}
        onKeyDown={(e) => {
          onGridKeyDown(e);
          const passesToTldraw = !editingCell && (e.ctrlKey || e.metaKey || e.key === "Escape");
          if (isEditing && !passesToTldraw) e.stopPropagation();
        }}
        onKeyUp={isEditing ? (e) => e.stopPropagation() : undefined}
        style={{
          width: shape.props.w,
          height: shape.props.h,
          display: "grid",
          gridTemplateColumns: `${TABLE_GUTTER_WIDTH}px ${colWidths.map((w) => `${w}px`).join(" ")}`,
          gridTemplateRows: `${TABLE_HEADER_HEIGHT}px ${rowHeights.map((h) => `${h}px`).join(" ")}`,
          pointerEvents: isEditing ? "all" : "none",
          background: "var(--background)",
          color: "var(--foreground)",
          border: isEditing ? "1px solid var(--ring)" : "1px solid var(--border)",
          boxSizing: "border-box",
          outline: "none",
          fontSize: 13,
          overflow: "hidden",
        }}
      >
        {/* Dragging the corner while editing ends the session so tldraw can move the shape. */}
        <div
          style={{ ...gutterStyle, cursor: isEditing ? "grab" : undefined }}
          onPointerDown={(e) => {
            if (isEditing && e.button === 0) {
              editor.setEditingShape(null);
              suppressReenterEditAfterEndingSession();
            }
          }}
        />
        <div style={{ display: "contents" }} onPointerDownCapture={interactive} onTouchEndCapture={interactive}>
          {colWidths.map((_, c) => (
            <div key={`h${c}`} style={gutterStyle}>
              {columnLabel(c)}
            </div>
          ))}
          {rowHeights.map((_, r) => (
            <div key={`r${r}`} style={{ display: "contents" }}>
              <div style={gutterStyle}>{r + 1}</div>
              {colWidths.map((_, c) => {
                const isSelected = isEditing && selected.col === c && selected.row === r;
                const isInput = editingCell?.col === c && editingCell.row === r;
                return (
                  <div
                    key={c}
                    data-cell={cellKey(c, r)}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      setSelected({ col: c, row: r });
                      if (!isInput) gridRef.current?.focus();
                    }}
                    onDoubleClick={() => startEdit({ col: c, row: r })}
                    style={{
                      position: "relative",
                      borderRight: "1px solid var(--border)",
                      borderBottom: "1px solid var(--border)",
                      boxSizing: "border-box",
                      padding: "0 6px",
                      display: "flex",
                      alignItems: "center",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      outline: isSelected ? "2px solid var(--ring)" : undefined,
                      outlineOffset: -2,
                    }}
                  >
                    {isInput ? (
                      <input
                        ref={inputRef}
                        value={editingCell.value}
                        onChange={(e) => setEditingCell({ ...editingCell, value: e.target.value })}
                        onKeyDown={onInputKeyDown}
                        onBlur={() => finishEdit(null, true)}
                        style={{
                          position: "absolute",
                          inset: 0,
                          width: "100%",
                          height: "100%",
                          padding: "0 6px",
                          border: "none",
                          outline: "none",
                          background: "var(--background)",
                          color: "inherit",
                          font: "inherit",
                        }}
                      />
                    ) : (
                      cells[cellKey(c, r)] ?? ""
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </HTMLContainer>
  );
}
