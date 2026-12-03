import { memo, type KeyboardEvent as ReactKeyboardEvent, type Ref } from "react";
import { cellKey } from "@/lib/tables/formula";

type TableCellProps = {
  col: number;
  row: number;
  display: string;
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
  isSelected,
  inRange,
  editValue,
  inputRef,
  onStartEdit,
  onEditChange,
  onEditKeyDown,
  onEditBlur,
}: TableCellProps) {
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
        alignItems: "center",
        whiteSpace: "nowrap",
        overflow: "hidden",
        background: inRange && !isSelected ? "color-mix(in srgb, var(--ring) 18%, transparent)" : undefined,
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
            background: "var(--background)",
            color: "inherit",
            font: "inherit",
          }}
        />
      ) : (
        display
      )}
    </div>
  );
});
