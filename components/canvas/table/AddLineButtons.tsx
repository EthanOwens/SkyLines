import { MAX_COLUMNS, MAX_ROWS, TABLE_GUTTER_WIDTH, TABLE_HEADER_HEIGHT, type Axis } from "@/lib/tables/grid";

type AddLineButtonsProps = {
  w: number;
  h: number;
  cols: number;
  rows: number;
  onAdd: (axis: Axis) => void;
};

export function AddLineButtons({ w, h, cols, rows, onAdd }: AddLineButtonsProps) {
  return (
    <>
      {(
        [
          { axis: "col", disabled: cols >= MAX_COLUMNS, label: "Add column", style: { left: w + 2, top: TABLE_HEADER_HEIGHT, width: 18, height: 24 } },
          { axis: "row", disabled: rows >= MAX_ROWS, label: "Add row", style: { top: h + 2, left: TABLE_GUTTER_WIDTH, height: 18, width: 24 } },
        ] as const
      ).map((b) => (
        <button
          key={b.axis}
          type="button"
          title={b.label}
          aria-label={b.label}
          disabled={b.disabled}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            if (e.button !== 0 || b.disabled) return;
            onAdd(b.axis);
          }}
          onPointerUp={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="opacity-30 hover:opacity-100"
          style={{
            position: "absolute",
            pointerEvents: "all",
            zIndex: 4,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 0,
            fontSize: 14,
            lineHeight: 1,
            borderRadius: 4,
            border: "1px solid var(--border)",
            background: "var(--background)",
            color: "var(--foreground)",
            cursor: b.disabled ? "default" : "pointer",
            ...b.style,
          }}
        >
          +
        </button>
      ))}
    </>
  );
}
