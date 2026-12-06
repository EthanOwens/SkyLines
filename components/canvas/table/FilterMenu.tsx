import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { buildFilter, type ColumnFilter } from "@/lib/tables/filter";

type FilterMenuProps = {
  position: { x: number; y: number };
  col: number;
  // Distinct displayed values of the column, sorted; `blanks` adds the "(Blanks)" entry.
  values: string[];
  blanks: boolean;
  current: ColumnFilter | undefined;
  onApply: (filter: ColumnFilter | null) => void;
  onClearAll: () => void;
  onClose: () => void;
};

// Keeps presses and keys inside the menu from reaching tldraw or the table's key handling.
function stop(e: SyntheticEvent) {
  e.stopPropagation();
}

const BLANK = "";

export function FilterMenu({ position, col, values, blanks, current, onApply, onClearAll, onClose }: FilterMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const all = useMemo(() => (blanks ? [BLANK, ...values] : values), [blanks, values]);
  const [selected, setSelected] = useState<string[]>(() => (current?.values ? all.filter((v) => current.values!.includes(v)) : all));
  const [contains, setContains] = useState(current?.contains ?? "");

  useEffect(() => {
    const close = (e: Event) => {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const toggle = (value: string) =>
    setSelected((s) => (s.includes(value) ? s.filter((v) => v !== value) : [...s, value]));
  const allSelected = all.every((v) => selected.includes(v));
  const button = "rounded px-2 py-1 text-xs hover:bg-accent disabled:opacity-40";

  return createPortal(
    <div
      ref={menuRef}
      data-filter-menu={col}
      onPointerDown={stop}
      onPointerUp={stop}
      onMouseDown={stop}
      onMouseUp={stop}
      onClick={stop}
      onDoubleClick={stop}
      onKeyDown={stop}
      onKeyUp={stop}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: "fixed",
        left: position.x,
        top: position.y,
        zIndex: 10000,
        width: 220,
        padding: 8,
        background: "var(--popover, var(--background))",
        color: "var(--popover-foreground, var(--foreground))",
        border: "1px solid var(--border)",
        borderRadius: 6,
        boxShadow: "0 4px 16px rgba(0,0,0,0.25)",
        fontSize: 13,
      }}
    >
      <input
        type="text"
        data-filter-contains=""
        placeholder="Contains..."
        value={contains}
        onChange={(e) => setContains(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") onApply(buildFilter(selected, all, contains));
        }}
        className="mb-2 h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs"
      />
      <label className="flex items-center gap-2 px-1 py-0.5">
        <input
          type="checkbox"
          data-filter-select-all=""
          checked={allSelected}
          onChange={() => setSelected(allSelected ? [] : all)}
        />
        <span>Select all</span>
      </label>
      <div style={{ maxHeight: 180, overflowY: "auto" }} className="my-1 border-y border-border py-1">
        {all.map((value) => (
          <label key={value === BLANK ? "\0blank" : value} className="flex items-center gap-2 px-1 py-0.5">
            <input
              type="checkbox"
              data-filter-value={value === BLANK ? "(Blanks)" : value}
              checked={selected.includes(value)}
              onChange={() => toggle(value)}
            />
            <span className="truncate">{value === BLANK ? "(Blanks)" : value}</span>
          </label>
        ))}
      </div>
      <div className="flex items-center justify-between gap-1">
        <button type="button" data-filter-clear-column="" disabled={!current} className={button} onClick={() => onApply(null)}>
          Clear filter
        </button>
        <button type="button" data-filter-clear-all="" className={button} onClick={onClearAll}>
          Clear all
        </button>
        <button
          type="button"
          data-filter-apply=""
          className={`${button} bg-primary text-primary-foreground hover:bg-primary/90`}
          onClick={() => onApply(buildFilter(selected, all, contains))}
        >
          Apply
        </button>
      </div>
    </div>,
    document.body,
  );
}
