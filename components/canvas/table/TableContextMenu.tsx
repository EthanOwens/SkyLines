import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type TableMenuItem =
  | { separator: true }
  | {
      label: string;
      run?: () => void;
      disabled?: boolean;
      children?: TableMenuItem[];
      // CSS color shown as a chip before the label.
      swatch?: string;
      checked?: boolean;
    };

type TableContextMenuProps = {
  position: { x: number; y: number };
  items: TableMenuItem[];
  onClose: () => void;
  // Closes the menu, runs the item and returns focus to the grid.
  onRun: (run: () => void) => void;
};

const panelStyle: React.CSSProperties = {
  minWidth: 170,
  padding: 4,
  background: "var(--popover, var(--background))",
  color: "var(--popover-foreground, var(--foreground))",
  border: "1px solid var(--border)",
  borderRadius: 6,
  boxShadow: "0 4px 16px rgba(0,0,0,0.25)",
  fontSize: 13,
};

// Opens to the right of its parent row, or the left when that would run off screen.
function SubmenuPanel({ items, onRun }: { items: TableMenuItem[]; onRun: (run: () => void) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [flip, setFlip] = useState(false);
  useLayoutEffect(() => {
    const rect = ref.current?.getBoundingClientRect();
    if (rect && rect.right > window.innerWidth) setFlip(true);
  }, []);
  return (
    <div
      ref={ref}
      role="menu"
      data-table-submenu=""
      style={{
        ...panelStyle,
        position: "absolute",
        top: -5,
        ...(flip ? { right: "100%" } : { left: "100%" }),
      }}
    >
      <MenuItems items={items} onRun={onRun} />
    </div>
  );
}

function MenuItems({ items, onRun }: { items: TableMenuItem[]; onRun: (run: () => void) => void }) {
  const [openSub, setOpenSub] = useState<string | null>(null);
  // Pointerdown runs the item so the edit session survives; the click that follows is skipped.
  const pressedRef = useRef(false);

  return (
    <>
      {items.map((item, i) => {
        if ("separator" in item) {
          return (
            <div key={`sep${i}`} role="separator" style={{ height: 1, margin: "4px 0", background: "var(--border)" }} />
          );
        }
        const { label, children } = item;
        const disabled = item.disabled ?? false;
        const buttonStyle: React.CSSProperties = {
          display: "flex",
          alignItems: "center",
          width: "100%",
          textAlign: "left",
          padding: "4px 8px",
          borderRadius: 4,
          opacity: disabled ? 0.4 : 1,
          cursor: disabled ? "default" : "pointer",
        };
        if (children) {
          const open = openSub === label;
          return (
            <div key={label} style={{ position: "relative" }} onPointerEnter={() => setOpenSub(label)}>
              <button
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={open}
                data-table-menu-item={label}
                className={open ? "bg-accent" : "hover:bg-accent"}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  if (e.button === 0) setOpenSub(open ? null : label);
                }}
                style={buttonStyle}
              >
                <span style={{ flex: 1 }}>{label}</span>
                <span aria-hidden="true">›</span>
              </button>
              {open && <SubmenuPanel items={children} onRun={onRun} />}
            </div>
          );
        }
        const run = item.run;
        return (
          <button
            key={label}
            role="menuitem"
            data-table-menu-item={label}
            disabled={disabled}
            onPointerEnter={() => setOpenSub(null)}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              if (e.button !== 0 || disabled || !run) return;
              pressedRef.current = true;
              onRun(run);
            }}
            onClick={() => {
              if (pressedRef.current) {
                pressedRef.current = false;
                return;
              }
              if (!disabled && run) onRun(run);
            }}
            className="hover:bg-accent"
            style={buttonStyle}
          >
            {item.swatch && (
              <span
                aria-hidden="true"
                style={{
                  width: 12,
                  height: 12,
                  marginRight: 6,
                  borderRadius: 2,
                  border: "1px solid var(--border)",
                  background: item.swatch,
                }}
              />
            )}
            <span style={{ flex: 1 }}>{label}</span>
            {item.checked && <span aria-hidden="true">✓</span>}
          </button>
        );
      })}
    </>
  );
}

export function TableContextMenu({ position, items, onClose, onRun }: TableContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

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

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      data-table-menu=""
      onContextMenu={(e) => e.preventDefault()}
      style={{ ...panelStyle, position: "fixed", left: position.x, top: position.y, zIndex: 10000 }}
    >
      <MenuItems items={items} onRun={onRun} />
    </div>,
    document.body,
  );
}
