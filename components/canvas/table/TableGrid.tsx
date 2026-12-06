import type { KeyboardEvent as ReactKeyboardEvent, Ref, TouchEventHandler } from "react";
import { cellKey, columnLabel, type createCellDisplay } from "@/lib/tables/formula";
import { conditionalStyle, type ConditionalRule } from "@/lib/tables/conditional";
import { cellDisplay, isChecked, resolveCellType } from "@/lib/tables/cellType";
import type { Axis, Pos } from "@/lib/tables/grid";
import { cellListId, findList, optionFor } from "@/lib/tables/lists";
import { mergeAt, type Merge } from "@/lib/tables/merges";
import { tableStyleFor, type CellStyle, type TableSettings } from "@/lib/tables/styles";
import { TableCell } from "./TableCell";

export const gutterStyle: React.CSSProperties = {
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

const resizeHandleStyle: React.CSSProperties = { position: "absolute", zIndex: 1 };

type TableGridProps = {
  colWidths: number[];
  rowHeights: number[];
  isEditing: boolean;
  displayCell: ReturnType<typeof createCellDisplay>;
  cells: Record<string, string>;
  rules: ConditionalRule[];
  styles: Record<string, CellStyle>;
  settings: TableSettings;
  merges: Merge[];
  // Rows taking no space (hidden by hand or by a filter), and just those hidden by hand.
  hiddenRows: ReadonlySet<number>;
  manualHiddenRows: ReadonlySet<number>;
  hiddenCols: ReadonlySet<number>;
  selected: Pos;
  inSelection: (pos: Pos) => boolean;
  editingCell: (Pos & { value: string }) | null;
  inputRef: Ref<HTMLInputElement>;
  // Where the fill handle sits (the selection's bottom-right corner), or null when it is hidden.
  fillHandle: { left: number; top: number } | null;
  onAutoFit: (col: number) => void;
  onPointerDownCapture: (e: React.PointerEvent<HTMLElement>) => void;
  onTouchEndCapture: TouchEventHandler<HTMLElement> | undefined;
  onStartEdit: (col: number, row: number) => void;
  onEditChange: (value: string, caret: number) => void;
  onEditSelect: (caret: number) => void;
  onEditKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
  onEditBlur: (e: React.FocusEvent<HTMLInputElement>) => void;
};

const visibleCount = (hidden: ReadonlySet<number>, from: number, to: number) => {
  let n = 0;
  for (let i = from; i <= to; i++) if (!hidden.has(i)) n++;
  return n;
};

// A small double line on the header beside a hidden run; pressing it unhides the run. A run at
// the start sits on the first visible header's leading edge, any other on the previous header's trailing edge.
function UnhideMarkers({ axis, index, hidden }: { axis: Axis; index: number; hidden: ReadonlySet<number> }) {
  const runs: { from: number; to: number; edge: "start" | "end" }[] = [];
  if (hidden.has(index + 1)) {
    let to = index + 1;
    while (hidden.has(to + 1)) to++;
    runs.push({ from: index + 1, to, edge: "end" });
  }
  if (index > 0 && Array.from({ length: index }, (_, i) => hidden.has(i)).every(Boolean)) {
    runs.push({ from: 0, to: index - 1, edge: "start" });
  }
  const vertical = axis === "col";
  const line = "1px solid var(--muted-foreground)";
  return runs.map((run) => (
    <div
      key={run.edge}
      data-unhide={axis}
      data-from={run.from}
      data-to={run.to}
      title={`Show hidden ${vertical ? "columns" : "rows"}`}
      style={{
        position: "absolute",
        zIndex: 3,
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        ...(vertical
          ? { top: 0, height: "100%", width: 8, [run.edge === "end" ? "right" : "left"]: -4 }
          : { left: 0, width: "100%", height: 8, [run.edge === "end" ? "bottom" : "top"]: -4 }),
      }}
    >
      <div
        style={{
          boxSizing: "border-box",
          background: "var(--background)",
          ...(vertical
            ? { width: 5, height: 12, borderLeft: line, borderRight: line }
            : { height: 5, width: 12, borderTop: line, borderBottom: line }),
        }}
      />
    </div>
  ));
}

// Headers and cells. The wrapper is display:contents so they stay direct children of the CSS grid.
export function TableGrid({
  colWidths,
  rowHeights,
  isEditing,
  displayCell,
  cells,
  rules,
  styles,
  settings,
  merges,
  hiddenRows,
  manualHiddenRows,
  hiddenCols,
  selected,
  inSelection,
  editingCell,
  inputRef,
  fillHandle,
  onAutoFit,
  onPointerDownCapture,
  onTouchEndCapture,
  onStartEdit,
  onEditChange,
  onEditSelect,
  onEditKeyDown,
  onEditBlur,
}: TableGridProps) {
  // Extra width an unwrapped, left-aligned cell's text may use: the empty cells to its right.
  // `last` is the cell's last column, so a merge's own columns aren't counted.
  const spillFor = (c: number, last: number, r: number, style: CellStyle | undefined) => {
    if (style?.wrap || (style?.hAlign ?? "left") !== "left" || displayCell(cellKey(c, r)) === "") return 0;
    let extra = 0;
    for (let n = last + 1; n < colWidths.length; n++) {
      if (hiddenCols.has(n)) continue;
      if (
        displayCell(cellKey(n, r)) !== "" ||
        mergeAt(merges, n, r) ||
        (editingCell?.col === n && editingCell.row === r)
      ) {
        break;
      }
      extra += colWidths[n];
    }
    return extra;
  };
  return (
    <div style={{ display: "contents" }} onPointerDownCapture={onPointerDownCapture} onTouchEndCapture={onTouchEndCapture}>
      {colWidths.map((_, c) => hiddenCols.has(c) ? null : (
        <div key={`h${c}`} data-header="col" data-index={c} style={{ ...gutterStyle, position: "relative" }}>
          {columnLabel(c)}
          <UnhideMarkers axis="col" index={c} hidden={hiddenCols} />
          {isEditing && (
            <div
              data-resize="col"
              data-index={c}
              onDoubleClick={() => onAutoFit(c)}
              style={{ ...resizeHandleStyle, right: -3, top: 0, width: 6, height: "100%", cursor: "col-resize" }}
            />
          )}
        </div>
      ))}
      {rowHeights.map((_, r) => hiddenRows.has(r) ? null : (
        <div key={`r${r}`} style={{ display: "contents" }}>
          <div data-header="row" data-index={r} style={{ ...gutterStyle, position: "relative" }}>
            {r + 1}
            <UnhideMarkers axis="row" index={r} hidden={manualHiddenRows} />
            {isEditing && (
              <div
                data-resize="row"
                data-index={r}
                style={{ ...resizeHandleStyle, bottom: -3, left: 0, height: 6, width: "100%", cursor: "row-resize" }}
              />
            )}
          </div>
          {colWidths.map((_, c) => {
            if (hiddenCols.has(c)) return null;
            const merge = mergeAt(merges, c, r);
            // The merged cell is rendered once, at its top-left, spanning the covered cells.
            if (merge && (merge.c0 !== c || merge.r0 !== r)) return null;
            const style = styles[cellKey(c, r)];
            const lastCol = merge ? merge.c1 : c;
            const lastRow = merge ? merge.r1 : r;
            // Each shared edge is drawn once, by the cell above or to its left. A merge takes
            // its right and bottom edges from the cells on its far side.
            const right = styles[cellKey(lastCol, r)]?.border?.right ?? styles[cellKey(lastCol + 1, r)]?.border?.left;
            const bottom =
              styles[cellKey(c, lastRow)]?.border?.bottom ?? styles[cellKey(c, lastRow + 1)]?.border?.top;
            const tableStyle = tableStyleFor(settings, r);
            const type = resolveCellType(style, settings.columnTypes, settings.headerRow, c, r);
            const shown = displayCell(cellKey(c, r));
            const list = type === "dropdown" ? findList(settings.lists, cellListId(style, settings.columnTypes, settings.headerRow, c, r)) : undefined;
            const option = optionFor(list, cells[cellKey(c, r)] ?? "");
            const ruleStyle = rules.length ? conditionalStyle(rules, c, r, { display: displayCell, truthy: displayCell.truthy }) : undefined;
            return (
              <TableCell
                key={c}
                col={c}
                row={r}
                display={cellDisplay(cells[cellKey(c, r)] ?? "", shown, style, type)}
                cellType={type}
                checked={type === "checkbox" && isChecked(shown)}
                tagged={!!option}
                tagColor={option?.color}
                cellStyle={style}
                tableFill={tableStyle.fill}
                tableBold={tableStyle.bold}
                ruleStyle={ruleStyle}
                borderTop={r === 0 ? style?.border?.top : undefined}
                borderRight={right}
                borderBottom={bottom}
                borderLeft={c === 0 ? style?.border?.left : undefined}
                spill={type === "checkbox" || type === "dropdown" ? 0 : spillFor(c, lastCol, r, style)}
                spanCols={visibleCount(hiddenCols, c, lastCol)}
                spanRows={visibleCount(hiddenRows, r, lastRow)}
                filterState={settings.filterOn && r === 0 ? (settings.filters?.[c] ? "active" : "idle") : undefined}
                isSelected={isEditing && selected.col === c && selected.row === r}
                inRange={isEditing && inSelection({ col: c, row: r })}
                editValue={editingCell?.col === c && editingCell.row === r ? editingCell.value : null}
                inputRef={inputRef}
                onStartEdit={onStartEdit}
                onEditChange={onEditChange}
                onEditSelect={onEditSelect}
                onEditKeyDown={onEditKeyDown}
                onEditBlur={onEditBlur}
              />
            );
          })}
        </div>
      ))}
      {fillHandle && (
        <div
          data-fill-handle=""
          style={{
            position: "absolute",
            zIndex: 4,
            left: fillHandle.left - 5,
            top: fillHandle.top - 5,
            width: 7,
            height: 7,
            boxSizing: "border-box",
            background: "var(--ring)",
            border: "1px solid var(--background)",
            cursor: "crosshair",
          }}
        />
      )}
    </div>
  );
}
