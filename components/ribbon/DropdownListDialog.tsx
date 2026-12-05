"use client";

import { useState, type SyntheticEvent } from "react";
import { useValue, type Editor, type TLShapeId } from "@tldraw/tldraw";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { TableShape } from "@/components/canvas/TableShape";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NOTE_COLOR_SLOTS, getNotePaletteSize } from "@/lib/colors/noteColors";
import { deleteList, focusTableGrid, renameListOption, selectionFor, setCellType, setLists } from "@/lib/tables/actions";
import { cellKey } from "@/lib/tables/formula";
import { addOption, cellListId, makeList, moveOption, recolorOption, removeOption, replaceList } from "@/lib/tables/lists";
import { cssColor, type DropdownList } from "@/lib/tables/styles";
import { useAppStore } from "@/stores/appStore";

// Dialog events bubble through React portals to the host, where tldraw's canvas handlers
// would end the table's edit session.
function stopReactPropagation(e: SyntheticEvent) {
  e.stopPropagation();
}

const NO_LISTS: DropdownList[] = [];
const fieldClass = "h-7 rounded-md border border-input bg-transparent px-1.5 text-xs outline-none";

// Keeps its own text while typing and commits on blur or Enter, so a rename is one undo step.
function CommitInput({
  value,
  onCommit,
  label,
  className,
}: {
  value: string;
  onCommit: (value: string) => void;
  label: string;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <input
      aria-label={label}
      data-dd-field={label}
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

function newListId() {
  return `dd-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function DialogBody({
  editor,
  shapeId,
  mode,
  close,
}: {
  editor: Editor;
  shapeId: TLShapeId;
  mode: "apply" | "edit";
  close: () => void;
}) {
  const lists = useValue("dropdown lists", () => editor.getShape<TableShape>(shapeId)?.props.settings.lists ?? NO_LISTS, [editor, shapeId]);
  const [picked, setPicked] = useState<string | undefined>(() => {
    const shape = editor.getShape<TableShape>(shapeId);
    const sel = selectionFor(editor, shapeId);
    if (!shape || !sel) return undefined;
    const { settings, styles } = shape.props;
    return cellListId(styles[cellKey(sel.anchor.col, sel.anchor.row)], settings.columnTypes, settings.headerRow, sel.anchor.col, sel.anchor.row);
  });
  const list = lists.find((l) => l.id === picked) ?? lists[0];
  const slots = NOTE_COLOR_SLOTS.slice(0, getNotePaletteSize());

  const save = (next: DropdownList, label: string) => setLists(editor, shapeId, replaceList(lists, next), label);
  const create = () => {
    const created = makeList(newListId(), `List ${lists.length + 1}`, ["Option 1"]);
    setLists(editor, shapeId, [...lists, created], "new dropdown list");
    setPicked(created.id);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Dropdown list</DialogTitle>
        <DialogDescription>
          Cells show an option as a colored tag. Renaming an option updates the cells holding it; deleting one leaves
          their text as it is, untagged.
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap items-center gap-2">
        {list && (
          <select
            aria-label="List"
            data-dd-field="list"
            value={list.id}
            onChange={(e) => setPicked(e.target.value)}
            className={fieldClass}
          >
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        )}
        {list && (
          <CommitInput
            label="List name"
            value={list.name}
            onCommit={(name) => name.trim() && save({ ...list, name: name.trim() }, "rename dropdown list")}
            className="w-40"
          />
        )}
        <Button variant="outline" size="sm" data-dd-action="new-list" onClick={create}>
          <Plus className="mr-1 h-3.5 w-3.5" />
          New list
        </Button>
        {list && (
          <Button variant="ghost" size="sm" data-dd-action="delete-list" onClick={() => deleteList(editor, shapeId, list.id)}>
            <Trash2 className="mr-1 h-3.5 w-3.5" />
            Delete list
          </Button>
        )}
      </div>
      {list ? (
        <div className="flex flex-col gap-1.5">
          {list.options.map((option, i) => (
            <div key={i} data-dd-option={option.value} className="flex items-center gap-1.5 rounded-md border border-border p-1.5">
              <span
                aria-hidden="true"
                className="h-4 w-4 shrink-0 rounded-sm border border-border"
                style={{ background: option.color ? cssColor(option.color) : "var(--muted)" }}
              />
              <CommitInput
                label="Option"
                value={option.value}
                onCommit={(label) => renameListOption(editor, shapeId, list.id, i, label)}
                className="min-w-0 flex-1"
              />
              <select
                aria-label="Color"
                data-dd-field="color"
                value={option.color ?? ""}
                onChange={(e) => save(recolorOption(list, i, e.target.value || undefined), "recolor dropdown option")}
                className={fieldClass}
              >
                <option value="">No color</option>
                {slots.map((slot, n) => (
                  <option key={slot} value={slot}>
                    Palette {n + 1}
                  </option>
                ))}
                {option.color && !slots.includes(option.color as (typeof slots)[number]) && (
                  <option value={option.color}>{option.color}</option>
                )}
              </select>
              <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Move option up" data-dd-action="up" disabled={i === 0} onClick={() => save(moveOption(list, i, -1), "reorder dropdown option")}>
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
              <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Move option down" data-dd-action="down" disabled={i === list.options.length - 1} onClick={() => save(moveOption(list, i, 1), "reorder dropdown option")}>
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>
              <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Delete option" data-dd-action="delete" onClick={() => save(removeOption(list, i), "delete dropdown option")}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
          {list.options.length === 0 && <p className="text-xs text-muted-foreground">No options yet.</p>}
          <div>
            <Button variant="outline" size="sm" data-dd-action="add-option" onClick={() => save(addOption(list), "add dropdown option")}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              Add option
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No lists yet. Create one to get started.</p>
      )}
      <div className="flex justify-end gap-2">
        {mode === "apply" && (
          <Button
            size="sm"
            data-dd-action="apply"
            disabled={!list}
            onClick={() => {
              if (!list) return;
              setCellType(editor, shapeId, "dropdown", list.id);
              close();
            }}
          >
            Apply to selection
          </Button>
        )}
        <Button variant={mode === "apply" ? "outline" : "default"} size="sm" data-dd-action="done" onClick={close}>
          {mode === "apply" ? "Cancel" : "Done"}
        </Button>
      </div>
    </>
  );
}

// Edits a table's dropdown lists; in "apply" mode it also gives the selection the chosen list.
export function DropdownListDialog() {
  const request = useAppStore((s) => s.dropdownRequest);
  const setRequest = useAppStore((s) => s.setDropdownRequest);
  const editor = useAppStore((s) => s.activeCanvasEditor);

  const close = () => {
    if (!request) return;
    setRequest(null);
    focusTableGrid(request.shapeId);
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
      <Dialog open={request !== null && editor !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent
          data-dd-dialog=""
          className="grid-cols-[minmax(0,1fr)] max-h-[90vh] max-w-[calc(100%-1rem)] overflow-y-auto sm:max-w-xl"
          finalFocus={false}
        >
          {request && editor && <DialogBody editor={editor} shapeId={request.shapeId} mode={request.mode} close={close} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
