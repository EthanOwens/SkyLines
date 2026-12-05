"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { applySuggestion, suggestFunctions, type Suggestions } from "@/lib/tables/formulaEdit";

// Function-name suggestions for the word at the caret. Tab, or a click, inserts the highlighted one.
export function useFormulaSuggest(value: string | null, caret: number, enabled: boolean) {
  const found = enabled && value !== null ? suggestFunctions(value, caret) : null;
  const [index, setIndex] = useState(0);
  const signature = found ? `${found.start}:${found.items.map((i) => i.name).join(",")}` : "";
  useEffect(() => setIndex(0), [signature]);
  const active = found ? Math.min(index, found.items.length - 1) : 0;
  return {
    found,
    active,
    move: (delta: number) => found && setIndex((active + delta + found.items.length) % found.items.length),
    apply: (text: string, name?: string) => (found ? applySuggestion(text, found, name ?? found.items[active].name) : null),
  };
}

export function FormulaSuggestions({
  found,
  active,
  anchor,
  onPick,
}: {
  found: Suggestions | null;
  active: number;
  anchor: HTMLElement | null;
  onPick: (name: string) => void;
}) {
  if (!found || !anchor) return null;
  const rect = anchor.getBoundingClientRect();
  return createPortal(
    <div
      data-formula-suggestions=""
      className="fixed z-50 max-h-56 min-w-56 overflow-y-auto rounded-md bg-popover p-1 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10"
      style={{ left: rect.left, top: rect.bottom + 2 }}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {found.items.map((item, i) => (
        <button
          key={item.name}
          type="button"
          tabIndex={-1}
          data-formula-suggestion={item.name}
          data-active={i === active ? "" : undefined}
          className={`flex w-full flex-col rounded px-2 py-1 text-left hover:bg-accent ${i === active ? "bg-accent" : ""}`}
          onClick={() => onPick(item.name)}
        >
          <span className="font-medium">{item.name}</span>
          <span className="text-[10px] text-muted-foreground">{item.signature}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
