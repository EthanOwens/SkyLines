"use client";

import { useRef, useState, type KeyboardEvent, type FocusEvent } from "react";
import { useValue, type Editor, type TLShapeId } from "@tldraw/tldraw";
import type { TableShape } from "@/components/canvas/TableShape";
import { FormulaSuggestions, useFormulaSuggest } from "@/components/canvas/table/FormulaSuggestions";
import { focusTableGrid, setCellValue } from "@/lib/tables/actions";
import { cellKey, columnLabel } from "@/lib/tables/formula";
import { isPointing } from "@/lib/tables/formulaEdit";
import { useTableIndexVersion } from "@/lib/tables/index";
import { toDisplayFormula } from "@/lib/tables/tableRefs";
import type { Pos } from "@/lib/tables/grid";
import { useAppStore } from "@/stores/appStore";

// Shows the anchor cell's raw text; Enter writes it back, Escape discards the edit.
export function FormulaBar({ editor, shapeId, anchor }: { editor: Editor; shapeId: TLShapeId; anchor: Pos }) {
  const [input, setInput] = useState<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const draft = useAppStore((s) => (s.tableDraft?.shapeId === shapeId ? s.tableDraft : null));
  const key = cellKey(anchor.col, anchor.row);
  const stored = useValue("formula bar: raw text", () => editor.getShape<TableShape>(shapeId)?.props.cells[key] ?? "", [
    editor,
    shapeId,
    key,
  ]);
  // Formulas show table names, not the ids they are stored with; a rename re-renders through the index version.
  useTableIndexVersion();
  const raw = toDisplayFormula(stored);
  const suggest = useFormulaSuggest(draft?.value ?? null, draft?.caret ?? 0, draft?.from === "bar");
  const at = draft ?? { col: anchor.col, row: anchor.row };

  const patch = (next: Partial<NonNullable<typeof draft>>) => {
    const { tableDraft, setTableDraft } = useAppStore.getState();
    if (tableDraft?.shapeId === shapeId) setTableDraft({ ...tableDraft, ...next });
  };

  const finish = (save: boolean) => {
    const { tableDraft, setTableDraft } = useAppStore.getState();
    if (tableDraft?.shapeId !== shapeId) return;
    setTableDraft(null);
    if (save) setCellValue(editor, shapeId, tableDraft, tableDraft.value);
    focusTableGrid(shapeId);
  };

  const pick = (name?: string) => {
    if (!draft) return;
    const next = suggest.apply(draft.value, name);
    if (!next) return;
    patch({ value: next.text, caret: next.caret, pointed: null });
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(next.caret, next.caret);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (suggest.found && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      suggest.move(e.key === "ArrowDown" ? 1 : -1);
    } else if (suggest.found && e.key === "Tab") {
      e.preventDefault();
      pick();
    } else if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  };

  const onFocus = () => {
    const { tableDraft, setTableDraft } = useAppStore.getState();
    if (tableDraft?.shapeId === shapeId) patch({ from: "bar" });
    else setTableDraft({ shapeId, ...anchor, value: raw, caret: raw.length, from: "bar", pointed: null });
  };

  // Pointing at cells keeps focus; any other blur ends the edit like clicking away in a cell.
  const onBlur = (e: FocusEvent<HTMLInputElement>) => {
    if (isPointing() || (e.relatedTarget as HTMLElement | null)?.closest?.("[data-formula-suggestions]")) return;
    if (useAppStore.getState().tableDraft?.from !== "bar") return;
    const { tableDraft, setTableDraft } = useAppStore.getState();
    if (tableDraft?.shapeId !== shapeId) return;
    setTableDraft(null);
    setCellValue(editor, shapeId, tableDraft, tableDraft.value);
  };

  return (
    <div data-formula-bar="" className="flex items-center gap-1">
      <span
        data-formula-bar-address=""
        className="w-10 shrink-0 rounded-md border border-input px-1 py-1 text-center text-xs"
      >
        {columnLabel(at.col)}
        {at.row + 1}
      </span>
      <input
        ref={(el) => {
          inputRef.current = el;
          setInput(el);
        }}
        data-formula-bar-input=""
        aria-label="Formula bar"
        spellCheck={false}
        value={draft ? draft.value : raw}
        onChange={(e) => patch({ value: e.target.value, caret: e.target.selectionStart ?? e.target.value.length, pointed: null })}
        onSelect={(e) => {
          if (!isPointing()) patch({ caret: e.currentTarget.selectionStart ?? e.currentTarget.value.length });
        }}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
        className="h-7 w-44 rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring"
      />
      <FormulaSuggestions
        found={draft?.from === "bar" ? suggest.found : null}
        active={suggest.active}
        anchor={input}
        onPick={pick}
      />
    </div>
  );
}
