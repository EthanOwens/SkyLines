import { memo, useState, type KeyboardEvent as ReactKeyboardEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import { Filter } from "lucide-react";
import { parseReference } from "@/lib/references/format";
import { useResolvedReference } from "@/lib/references/useResolvedReference";
import { cellKey } from "@/lib/tables/formula";
import type { RuleStyle } from "@/lib/tables/conditional";
import { cssColor, type BorderStyle, type CellStyle, type CellType } from "@/lib/tables/styles";

const H_ALIGN = { left: "flex-start", center: "center", right: "flex-end" } as const;
const V_ALIGN = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;

function edgeCss(style: BorderStyle | undefined, fallback: string | undefined) {
  if (style === "none") return "none";
  if (style === "thin") return "1px solid var(--foreground)";
  if (style === "thick") return "3px solid var(--foreground)";
  return fallback;
}

// An empty linked cell shows where it points.
function LinkFallback({ link }: { link: string }) {
  const resolved = useResolvedReference(parseReference(link));
  return <>{resolved ? resolved.title : link}</>;
}

type TableCellProps = {
  col: number;
  row: number;
  display: string;
  cellType: CellType;
  // Only read by checkbox cells.
  checked: boolean;
  // Only read by dropdown cells: a value that names an option is drawn as a tag in its color.
  tagged: boolean;
  tagColor: string | undefined;
  cellStyle: CellStyle | undefined;
  // From the table style; the cell's own fill and bold take precedence.
  tableFill: string | undefined;
  tableBold: boolean | undefined;
  // From the first matching conditional rule; beats the cell's own fill and color.
  ruleStyle: RuleStyle | undefined;
  isSelected: boolean;
  inRange: boolean;
  // Resolved edge styles; undefined draws the default gridline (or nothing on top/left).
  borderTop: BorderStyle | undefined;
  borderRight: BorderStyle | undefined;
  borderBottom: BorderStyle | undefined;
  borderLeft: BorderStyle | undefined;
  // Width of the empty cells to the right that this cell's text may overflow into.
  spill: number;
  // Grid tracks covered; above 1 only for a merged cell.
  spanCols: number;
  spanRows: number;
  // Set on header-row cells while the filter row is on; "active" when the column has a filter.
  filterState: "idle" | "active" | undefined;
  // Non-null only for the cell whose input is open.
  editValue: string | null;
  inputRef: Ref<HTMLInputElement>;
  onStartEdit: (col: number, row: number) => void;
  onEditChange: (value: string, caret: number) => void;
  onEditSelect: (caret: number) => void;
  onEditKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
  onEditBlur: (e: React.FocusEvent<HTMLInputElement>) => void;
};

// The handlers are stable, so a cell re-renders only when its own props change.
export const TableCell = memo(function TableCell({
  col,
  row,
  display,
  cellType,
  checked,
  tagged,
  tagColor,
  cellStyle,
  tableFill,
  tableBold,
  ruleStyle,
  isSelected,
  inRange,
  borderTop,
  borderRight,
  borderBottom,
  borderLeft,
  spill,
  spanCols,
  spanRows,
  filterState,
  editValue,
  inputRef,
  onStartEdit,
  onEditChange,
  onEditSelect,
  onEditKeyDown,
  onEditBlur,
}: TableCellProps) {
  const ownFill = ruleStyle?.fill ?? cellStyle?.fill;
  const fill = ownFill ? cssColor(ownFill) : tableFill;
  const textColor = ruleStyle?.color ?? cellStyle?.color;
  const wrap = !!cellStyle?.wrap;
  const isCheckbox = cellType === "checkbox";
  const hAlign = cellStyle?.hAlign ?? (isCheckbox ? "center" : "left");
  const merged = spanCols > 1 || spanRows > 1;
  const link = cellStyle?.link;
  const comment = cellStyle?.comment;
  const linked = !!link && !isCheckbox;
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const rangeTint = "color-mix(in srgb, var(--ring) 18%, transparent)";
  return (
    <div
      data-cell={cellKey(col, row)}
      data-col={col}
      data-row={row}
      data-merge={merged ? `${spanCols}x${spanRows}` : undefined}
      data-border-top={borderTop}
      data-border-right={borderRight}
      data-border-bottom={borderBottom}
      data-border-left={borderLeft}
      data-cell-link={link}
      data-cell-comment={comment}
      onDoubleClick={isCheckbox ? undefined : () => onStartEdit(col, row)}
      onPointerOver={
        comment
          ? (e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setTip({ x: rect.left, y: rect.bottom + 2 });
            }
          : undefined
      }
      onPointerOut={comment ? () => setTip(null) : undefined}
      style={{
        position: "relative",
        // Explicit placement, offset by the header track; other cells auto-place around it.
        gridColumn: merged ? `${col + 2} / span ${spanCols}` : undefined,
        gridRow: merged ? `${row + 2} / span ${spanRows}` : undefined,
        borderTop: edgeCss(borderTop, undefined),
        borderLeft: edgeCss(borderLeft, undefined),
        borderRight: edgeCss(borderRight, "1px solid var(--border)"),
        borderBottom: edgeCss(borderBottom, "1px solid var(--border)"),
        boxSizing: "border-box",
        padding: cellType === "dropdown" || filterState ? "0 18px 0 6px" : "0 6px",
        display: "flex",
        alignItems: V_ALIGN[cellStyle?.vAlign ?? "middle"],
        justifyContent: H_ALIGN[hAlign],
        fontWeight: ruleStyle?.bold || cellStyle?.bold || tableBold ? 700 : undefined,
        fontStyle: cellStyle?.italic ? "italic" : undefined,
        textDecoration: [cellStyle?.strike && "line-through", linked && "underline"].filter(Boolean).join(" ") || undefined,
        color: linked ? "var(--primary)" : textColor ? cssColor(textColor) : undefined,
        fontSize: cellStyle?.fontSize,
        whiteSpace: wrap ? "normal" : "nowrap",
        overflowWrap: wrap ? "anywhere" : undefined,
        textAlign: hAlign,
        overflow: spill > 0 ? "visible" : "hidden",
        zIndex: spill > 0 ? 1 : undefined,
        backgroundColor: fill,
        backgroundImage: inRange && !isSelected ? `linear-gradient(${rangeTint}, ${rangeTint})` : undefined,
        outline: isSelected ? "2px solid var(--ring)" : undefined,
        outlineOffset: -2,
      }}
    >
      {editValue !== null ? (
        <input
          ref={inputRef}
          type={cellType === "date" ? "date" : "text"}
          data-cell-input={cellType}
          value={editValue}
          onChange={(e) => onEditChange(e.target.value, e.target.selectionStart ?? e.target.value.length)}
          onSelect={(e) => onEditSelect(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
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
      ) : isCheckbox ? (
        <input
          type="checkbox"
          data-checkbox=""
          checked={checked}
          readOnly
          tabIndex={-1}
          style={{ width: 14, height: 14, margin: 0, accentColor: "var(--primary)", cursor: "pointer" }}
        />
      ) : cellType === "dropdown" ? (
        <>
          {display !== "" &&
            (tagged ? (
              <span
                data-dropdown-tag={display}
                style={{
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  padding: "1px 8px",
                  borderRadius: 999,
                  background: tagColor ? `color-mix(in srgb, ${cssColor(tagColor)} 45%, transparent)` : "var(--muted)",
                  border: `1px solid ${tagColor ? cssColor(tagColor) : "var(--border)"}`,
                }}
              >
                {display}
              </span>
            ) : (
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{display}</span>
            ))}
          <span
            data-dropdown-chevron=""
            aria-hidden="true"
            style={{
              position: "absolute",
              right: 2,
              top: 0,
              bottom: 0,
              display: "flex",
              alignItems: "center",
              padding: "0 3px",
              cursor: "pointer",
              fontSize: 10,
              color: "var(--muted-foreground)",
            }}
          >
            {"▾"}
          </span>
        </>
      ) : display === "" && linked ? (
        <span data-cell-link-text="" style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
          <LinkFallback link={link} />
        </span>
      ) : spill > 0 ? (
        <span
          data-cell-spill={spill}
          style={{ flexShrink: 0, width: `calc(100% + ${spill}px)`, overflow: "hidden", textOverflow: "clip" }}
        >
          {display}
        </span>
      ) : wrap ? (
        <span data-cell-wrap="" style={{ maxHeight: "100%", overflow: "hidden" }}>
          {display}
        </span>
      ) : (
        display
      )}
      {filterState && (
        <span
          data-filter-button={col}
          data-filter-active={filterState === "active" ? "true" : "false"}
          title="Filter"
          style={{
            position: "absolute",
            right: 2,
            top: 0,
            bottom: 0,
            display: "flex",
            alignItems: "center",
            padding: "0 2px",
            cursor: "pointer",
            color: filterState === "active" ? "var(--primary)" : "var(--muted-foreground)",
          }}
        >
          <Filter size={12} fill={filterState === "active" ? "currentColor" : "none"} aria-hidden="true" />
        </span>
      )}
      {comment && (
        <span
          data-cell-comment-marker=""
          aria-hidden="true"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            width: 0,
            height: 0,
            borderTop: "7px solid var(--destructive, #dc2626)",
            borderLeft: "7px solid transparent",
            pointerEvents: "none",
          }}
        />
      )}
      {comment &&
        tip &&
        createPortal(
          <div
            data-cell-comment-tip=""
            role="tooltip"
            style={{
              position: "fixed",
              left: tip.x,
              top: tip.y,
              zIndex: 10000,
              maxWidth: 260,
              padding: "4px 8px",
              borderRadius: 6,
              fontSize: 12,
              whiteSpace: "pre-wrap",
              pointerEvents: "none",
              background: "var(--popover, var(--background))",
              color: "var(--popover-foreground, var(--foreground))",
              border: "1px solid var(--border)",
              boxShadow: "0 4px 16px rgba(0,0,0,0.25)",
            }}
          >
            {comment}
          </div>,
          document.body,
        )}
    </div>
  );
});
