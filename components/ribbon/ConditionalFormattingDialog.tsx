"use client";

import { useState, type SyntheticEvent } from "react";
import { useValue, type Editor, type TLShapeId } from "@tldraw/tldraw";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { TableShape } from "@/components/canvas/TableShape";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NOTE_COLOR_SLOTS, getNotePaletteSize } from "@/lib/colors/noteColors";
import { focusTableGrid, selectionFor, setConditionalRules } from "@/lib/tables/actions";
import { RULE_KINDS, parseRangeText, parseRules, type ConditionalRule, type RuleKind } from "@/lib/tables/conditional";
import { cellKey, columnLabel } from "@/lib/tables/formula";
import { isCellColor } from "@/lib/tables/styles";

// Dialog events bubble through React portals to the host, where tldraw's canvas handlers
// would end the table's edit session.
function stopReactPropagation(e: SyntheticEvent) {
  e.stopPropagation();
}

const DEFAULT_FILL = "#ef4444";
const fieldClass = "h-7 rounded-md border border-input bg-transparent px-1.5 text-xs outline-none";

// Keeps its own text while typing and commits on blur or Enter, so a rule edit is one undo step.
function CommitInput({
  value,
  onCommit,
  label,
  className,
  invalid,
}: {
  value: string;
  onCommit: (value: string) => void;
  label: string;
  className?: string;
  invalid?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <input
      aria-label={label}
      aria-invalid={invalid || undefined}
      data-cf-field={label}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setDraft(null);
      }}
      className={`${fieldClass} ${className ?? ""}`}
    />
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | undefined;
  onChange: (color: string | undefined) => void;
}) {
  const slots = NOTE_COLOR_SLOTS.slice(0, getNotePaletteSize());
  const mode = !value ? "" : value.startsWith("#") ? "custom" : value;
  return (
    <span className="flex items-center gap-1">
      <select
        aria-label={label}
        data-cf-field={label}
        value={mode}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === "" ? undefined : v === "custom" ? DEFAULT_FILL : v);
        }}
        className={fieldClass}
      >
        <option value="">{label}: none</option>
        {slots.map((slot, i) => (
          <option key={slot} value={slot}>
            {label}: palette {i + 1}
          </option>
        ))}
        <option value="custom">{label}: custom</option>
      </select>
      {mode === "custom" && (
        <CommitInput
          label={`${label} hex`}
          value={value!}
          onCommit={(v) => isCellColor(v) && v.startsWith("#") && onChange(v.toLowerCase())}
          invalid={!isCellColor(value)}
          className="w-20"
        />
      )}
    </span>
  );
}

function rangeText(r: ConditionalRule["range"]) {
  const a = cellKey(r.c0, r.r0);
  return r.c0 === r.c1 && r.r0 === r.r1 ? a : `${a}:${cellKey(r.c1, r.r1)}`;
}

function RuleRow({
  rule,
  index,
  count,
  cols,
  rows,
  update,
  move,
  remove,
}: {
  rule: ConditionalRule;
  index: number;
  count: number;
  cols: number;
  rows: number;
  update: (patch: Partial<ConditionalRule>) => void;
  move: (delta: -1 | 1) => void;
  remove: () => void;
}) {
  const kind = RULE_KINDS.find((k) => k.id === rule.kind)!;
  return (
    <div data-cf-rule={rule.id} className="flex flex-wrap items-center gap-1.5 rounded-md border border-border p-2">
      <span className="w-4 text-center text-xs text-muted-foreground">{index + 1}</span>
      <CommitInput
        label="Range"
        value={rangeText(rule.range)}
        onCommit={(v) => {
          const range = parseRangeText(v, cols, rows);
          if (range) update({ range });
        }}
        className="w-24"
      />
      <select
        aria-label="Rule type"
        data-cf-field="Rule type"
        value={rule.kind}
        onChange={(e) => update({ kind: e.target.value as RuleKind })}
        className={fieldClass}
      >
        {RULE_KINDS.map((k) => (
          <option key={k.id} value={k.id}>
            {k.label}
          </option>
        ))}
      </select>
      {kind.values >= 1 && (
        <CommitInput
          label={rule.kind === "formula" ? "Formula" : "Value"}
          value={rule.value ?? ""}
          onCommit={(value) => update({ value })}
          className={rule.kind === "formula" ? "w-44" : "w-20"}
        />
      )}
      {kind.values === 2 && <CommitInput label="And" value={rule.value2 ?? ""} onCommit={(value2) => update({ value2 })} className="w-20" />}
      <ColorField label="Fill" value={rule.style.fill} onChange={(fill) => update({ style: { ...rule.style, fill } })} />
      <ColorField label="Text" value={rule.style.color} onChange={(color) => update({ style: { ...rule.style, color } })} />
      <label className="flex items-center gap-1 text-xs">
        <input
          type="checkbox"
          aria-label="Bold"
          data-cf-field="Bold"
          checked={!!rule.style.bold}
          onChange={(e) => update({ style: { ...rule.style, bold: e.target.checked || undefined } })}
        />
        Bold
      </label>
      <span className="ml-auto flex items-center">
        <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Move rule up" data-cf-action="up" disabled={index === 0} onClick={() => move(-1)}>
          <ArrowUp className="h-3.5 w-3.5" />
        </Button>
        <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Move rule down" data-cf-action="down" disabled={index === count - 1} onClick={() => move(1)}>
          <ArrowDown className="h-3.5 w-3.5" />
        </Button>
        <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Delete rule" data-cf-action="delete" onClick={remove}>
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </span>
    </div>
  );
}

export function ConditionalFormattingDialog({
  editor,
  shapeId,
  open,
  onOpenChange,
}: {
  editor: Editor;
  shapeId: TLShapeId;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const stored = useValue(
    "conditional rules",
    () => editor.getShape<TableShape>(shapeId)?.props.settings.conditional,
    [editor, shapeId],
  );
  const cols = useValue("conditional cols", () => editor.getShape<TableShape>(shapeId)?.props.colWidths.length ?? 0, [editor, shapeId]);
  const rows = useValue("conditional rows", () => editor.getShape<TableShape>(shapeId)?.props.rowHeights.length ?? 0, [editor, shapeId]);
  const rules = parseRules(stored);

  const save = (next: ConditionalRule[]) => setConditionalRules(editor, shapeId, next);
  const add = (wholeTable: boolean) => {
    const range = wholeTable || !selectionFor(editor, shapeId)
      ? { c0: 0, r0: 0, c1: cols - 1, r1: rows - 1 }
      : selectionFor(editor, shapeId)!.range;
    const id = `cf-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    save([...rules, { id, range, kind: "gt", value: "0", style: { fill: DEFAULT_FILL } }]);
  };

  return (
    <div
      style={{ display: "contents" }}
      onPointerDown={stopReactPropagation}
      onPointerUp={stopReactPropagation}
      onMouseDown={stopReactPropagation}
      onMouseUp={stopReactPropagation}
      onClick={stopReactPropagation}
      onDoubleClick={stopReactPropagation}
      onTouchStart={stopReactPropagation}
      onTouchEnd={stopReactPropagation}
      onKeyDown={stopReactPropagation}
      onKeyUp={stopReactPropagation}
    >
      <Dialog
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
          if (!next) focusTableGrid(shapeId);
        }}
      >
        <DialogContent
          data-cf-dialog=""
          className="grid-cols-[minmax(0,1fr)] max-h-[90vh] max-w-[calc(100%-1rem)] overflow-y-auto sm:max-w-3xl"
          finalFocus={false}
        >
          <DialogHeader>
            <DialogTitle>Conditional formatting</DialogTitle>
            <DialogDescription>
              The first matching rule wins and overrides the cell&apos;s own fill and text color. Ranges look like A1:C5
              (this table is A1:{cellKey(cols - 1, rows - 1)}, columns A to {columnLabel(cols - 1)}).
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {rules.length === 0 && <p className="text-xs text-muted-foreground">No rules yet.</p>}
            {rules.map((rule, i) => (
              <RuleRow
                key={rule.id}
                rule={rule}
                index={i}
                count={rules.length}
                cols={cols}
                rows={rows}
                update={(patch) => save(rules.map((r) => (r.id === rule.id ? { ...r, ...patch } : r)))}
                move={(delta) => {
                  const next = [...rules];
                  [next[i], next[i + delta]] = [next[i + delta], next[i]];
                  save(next);
                }}
                remove={() => save(rules.filter((r) => r.id !== rule.id))}
              />
            ))}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" data-cf-action="add" onClick={() => add(false)}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              Add rule for selection
            </Button>
            <Button variant="outline" size="sm" data-cf-action="add-table" onClick={() => add(true)}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              Add rule for whole table
            </Button>
            <Button size="sm" className="ml-auto" data-cf-action="done" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
