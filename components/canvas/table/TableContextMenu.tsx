import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export type TableMenuItem = { label: string; run: () => void; disabled: boolean };

type TableContextMenuProps = {
  position: { x: number; y: number };
  items: TableMenuItem[];
  onClose: () => void;
  // Closes the menu, runs the item and returns focus to the grid.
  onRun: (run: () => void) => void;
};

export function TableContextMenu({ position, items, onClose, onRun }: TableContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const menuPressedRef = useRef(false);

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
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: "fixed",
        left: position.x,
        top: position.y,
        zIndex: 10000,
        minWidth: 170,
        padding: 4,
        background: "var(--popover, var(--background))",
        color: "var(--popover-foreground, var(--foreground))",
        border: "1px solid var(--border)",
        borderRadius: 6,
        boxShadow: "0 4px 16px rgba(0,0,0,0.25)",
        fontSize: 13,
      }}
    >
      {items.map((item) => (
        <button
          key={item.label}
          role="menuitem"
          disabled={item.disabled}
          // Act on pointerdown: moving focus to the button can end the shape's edit session
          // before a real click fires. onClick covers keyboard activation.
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            if (e.button !== 0 || item.disabled) return;
            menuPressedRef.current = true;
            onRun(item.run);
          }}
          onClick={() => {
            if (menuPressedRef.current) {
              menuPressedRef.current = false;
              return;
            }
            if (!item.disabled) onRun(item.run);
          }}
          className="hover:bg-accent"
          style={{
            display: "block",
            width: "100%",
            textAlign: "left",
            padding: "4px 8px",
            borderRadius: 4,
            opacity: item.disabled ? 0.4 : 1,
            cursor: item.disabled ? "default" : "pointer",
          }}
        >
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
