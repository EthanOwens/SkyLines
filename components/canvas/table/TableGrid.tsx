import type { KeyboardEvent as ReactKeyboardEvent, Ref, TouchEventHandler } from "react";
import { cellKey, columnLabel } from "@/lib/tables/formula";
import { formatCellValue } from "@/lib/tables/format";
import type { Pos } from "@/lib/tables/grid";
import type { CellStyle } from "@/lib/tables/styles";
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
  displayCell: (key: string) => string;
  styles: Record<string, CellStyle>;
  selected: Pos;
  inSelection: (pos: Pos) => boolean;
  editingCell: (Pos & { value: string }) | null;
  inputRef: Ref<HTMLInputElement>;
  onPointerDownCapture: (e: React.PointerEvent<HTMLElement>) => void;
  onTouchEndCapture: TouchEventHandler<HTMLElement> | undefined;
  onStartEdit: (col: number, row: number) => void;
  onEditChange: (value: string) => void;
  onEditKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
  onEditBlur: () => void;
};

// Headers and cells. The wrapper is display:contents so they stay direct children of the CSS grid.
export function TableGrid({
  colWidths,
  rowHeights,
  isEditing,
  displayCell,
  styles,
  selected,
  inSelection,
  editingCell,
  inputRef,
  onPointerDownCapture,
  onTouchEndCapture,
  onStartEdit,
  onEditChange,
  onEditKeyDown,
  onEditBlur,
}: TableGridProps) {
  // Extra width an unwrapped, left-aligned cell's text may use: the empty cells to its right.
  const spillFor = (c: number, r: number, style: CellStyle | undefined) => {
    if (style?.wrap || (style?.hAlign ?? "left") !== "left" || displayCell(cellKey(c, r)) === "") return 0;
    let extra = 0;
    for (let n = c + 1; n < colWidths.length; n++) {
      if (displayCell(cellKey(n, r)) !== "" || (editingCell?.col === n && editingCell.row === r)) break;
      extra += colWidths[n];
    }
    return extra;
  };
  return (
    <div style={{ display: "contents" }} onPointerDownCapture={onPointerDownCapture} onTouchEndCapture={onTouchEndCapture}>
      {colWidths.map((_, c) => (
        <div key={`h${c}`} data-header="col" data-index={c} style={{ ...gutterStyle, position: "relative" }}>
          {columnLabel(c)}
          {isEditing && (
            <div
              data-resize="col"
              data-index={c}
              style={{ ...resizeHandleStyle, right: -3, top: 0, width: 6, height: "100%", cursor: "col-resize" }}
            />
          )}
        </div>
      ))}
      {rowHeights.map((_, r) => (
        <div key={`r${r}`} style={{ display: "contents" }}>
          <div data-header="row" data-index={r} style={{ ...gutterStyle, position: "relative" }}>
            {r + 1}
            {isEditing && (
              <div
                data-resize="row"
                data-index={r}
                style={{ ...resizeHandleStyle, bottom: -3, left: 0, height: 6, width: "100%", cursor: "row-resize" }}
              />
            )}
          </div>
          {colWidths.map((_, c) => {
            const style = styles[cellKey(c, r)];
            // Each shared edge is drawn once, by the cell above or to its left.
            const right = style?.border?.right ?? styles[cellKey(c + 1, r)]?.border?.left;
            const bottom = style?.border?.bottom ?? styles[cellKey(c, r + 1)]?.border?.top;
            return (
              <TableCell
                key={c}
                col={c}
                row={r}
                display={formatCellValue(displayCell(cellKey(c, r)), style)}
                cellStyle={style}
                borderTop={r === 0 ? style?.border?.top : undefined}
                borderRight={right}
                borderBottom={bottom}
                borderLeft={c === 0 ? style?.border?.left : undefined}
                spill={spillFor(c, r, style)}
                isSelected={isEditing && selected.col === c && selected.row === r}
                inRange={isEditing && inSelection({ col: c, row: r })}
                editValue={editingCell?.col === c && editingCell.row === r ? editingCell.value : null}
                inputRef={inputRef}
                onStartEdit={onStartEdit}
                onEditChange={onEditChange}
                onEditKeyDown={onEditKeyDown}
                onEditBlur={onEditBlur}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}
