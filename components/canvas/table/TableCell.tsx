import { memo, type KeyboardEvent as ReactKeyboardEvent, type Ref } from "react";
import { cellKey } from "@/lib/tables/formula";
import { cssColor, type CellStyle } from "@/lib/tables/styles";

const H_ALIGN = { left: "flex-start", center: "center", right: "flex-end" } as const;
const V_ALIGN = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;

type TableCellProps = {
  col: number;
  row: number;
  display: string;
  cellStyle: CellStyle | undefined;
  isSelected: boolean;
  inRange: boolean;
  // Non-null only for the cell whose input is open.
  editValue: string | null;
  inputRef: Ref<HTMLInputElement>;
  onStartEdit: (col: number, row: number) => void;
  onEditChange: (value: string) => void;
  onEditKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
  onEditBlur: () => void;
};

// The handlers are stable, so a cell re-renders only when its own props change.
export const TableCell = memo(function TableCell({
  col,
  row,
  display,
  cellStyle,
  isSelected,
  inRange,
  editValue,
  inputRef,
  onStartEdit,
  onEditChange,
  onEditKeyDown,
  onEditBlur,
}: TableCellProps) {
  const fill = cellStyle?.fill ? cssColor(cellStyle.fill) : undefined;
  const hAlign = cellStyle?.hAlign ?? "left";
  const rangeTint = "color-mix(in srgb, var(--ring) 18%, transparent)";
  return (
    <div
      data-cell={cellKey(col, row)}
      data-col={col}
      data-row={row}
      onDoubleClick={() => onStartEdit(col, row)}
      style={{
        position: "relative",
        borderRight: "1px solid var(--border)",
        borderBottom: "1px solid var(--border)",
        boxSizing: "border-box",
        padding: "0 6px",
        display: "flex",
        alignItems: V_ALIGN[cellStyle?.vAlign ?? "middle"],
        justifyContent: H_ALIGN[hAlign],
        fontWeight: cellStyle?.bold ? 700 : undefined,
        fontStyle: cellStyle?.italic ? "italic" : undefined,
        textDecoration: cellStyle?.strike ? "line-through" : undefined,
        color: cellStyle?.color ? cssColor(cellStyle.color) : undefined,
        fontSize: cellStyle?.fontSize,
        whiteSpace: "nowrap",
        overflow: "hidden",
        backgroundColor: fill,
        backgroundImage: inRange && !isSelected ? `linear-gradient(${rangeTint}, ${rangeTint})` : undefined,
        outline: isSelected ? "2px solid var(--ring)" : undefined,
        outlineOffset: -2,
      }}
    >
      {editValue !== null ? (
        <input
          ref={inputRef}
          value={editValue}
          onChange={(e) => onEditChange(e.target.value)}
          onKeyDown={onEditKeyDown}
          onBlur={onEditBlur}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            padding: "0 6px",
            border: "none",
            outline: "none",
            background: fill ?? "var(--background)",
            color: "inherit",
            textAlign: hAlign,
            font: "inherit",
          }}
        />
      ) : (
        display
      )}
    </div>
  );
});
