// Gives every table on the open page a stable id and a unique name, keeps the table index in
// step with the editor, and stores typed table names as ids.

import type { Editor, TLShape } from "@tldraw/tldraw";
import {
  applyLiveChanges,
  ensureTableIndex,
  setLivePage,
  setPageTables,
  tableIdClaimed,
  takenTableNames,
} from "@/lib/tables/index";
import { defaultTableName, isNameTaken, legacyTableId, retargetTableRefs, toStoredFormula } from "@/lib/tables/tableRefs";
import type { TableShape } from "../TableShape";

const isTable = (shape: TLShape): shape is TableShape => shape.type === "table";

// A new shape (created, duplicated or pasted) gets a random id when it has none or another table
// holds it. When a page is opened ("open"), a table without a usable id gets one derived from its
// page and shape instead, so it is the same on every reopen and device even though nothing is
// written until the page is next saved.
function withIdentity(editor: Editor, shape: TableShape, pageId: string, mode: "create" | "open"): TableShape {
  const { settings } = shape.props;
  const fresh = () => (mode === "open" ? legacyTableId(pageId, shape.id) : crypto.randomUUID());
  let tableId = settings.tableId;
  if (!tableId || tableIdClaimed(editor, tableId, pageId, shape.id, mode)) tableId = fresh();
  const taken = takenTableNames(editor, shape.id);
  let name = settings.name?.trim();
  if (!name || isNameTaken(taken, name)) name = defaultTableName(taken);
  if (tableId === settings.tableId && name === settings.name) return shape;
  // A copy's formulas that name its original by id refer to the copy itself.
  const cells = settings.tableId && tableId !== settings.tableId ? retargetTableRefs(shape.props.cells, new Map([[settings.tableId, tableId]])) : shape.props.cells;
  return { ...shape, props: { ...shape.props, cells, settings: { ...settings, tableId, name } } };
}

// Gives tables that lack an id or name one without recording a user edit; the page is saved
// with the next real change.
export function ensureTableIdentity(editor: Editor, pageId: string) {
  for (const shape of editor.getCurrentPageShapes()) {
    if (!isTable(shape)) continue;
    const next = withIdentity(editor, shape, pageId, "open");
    if (next === shape) continue;
    // Put one at a time so the next table sees this one's name.
    editor.store.mergeRemoteChanges(() => editor.store.put([next]));
  }
}

// Stored formulas name tables by id, so renaming a table never breaks them.
function storeTableRefs(prev: TableShape, next: TableShape): TableShape {
  if (prev.props.cells === next.props.cells) return next;
  let cells: Record<string, string> | null = null;
  for (const [key, value] of Object.entries(next.props.cells)) {
    if (value === prev.props.cells[key] || !value.startsWith("=") || !value.includes("!")) continue;
    const stored = toStoredFormula(value);
    if (stored !== value) (cells ??= { ...next.props.cells })[key] = stored;
  }
  return cells ? { ...next, props: { ...next.props, cells } } : next;
}

export function attachTableIdentity(editor: Editor, page: { id: string; noteId: string; userId: string }): () => void {
  void ensureTableIndex(page.userId);
  setLivePage(page.id);
  const stopCreate = editor.sideEffects.registerBeforeCreateHandler("shape", (shape) =>
    isTable(shape) ? withIdentity(editor, shape, page.id, "create") : shape,
  );
  const stopChange = editor.sideEffects.registerBeforeChangeHandler("shape", (prev, next) =>
    isTable(prev) && isTable(next) ? storeTableRefs(prev, next) : next,
  );
  ensureTableIdentity(editor, page.id);
  setPageTables(page.id, page.noteId, editor.getCurrentPageShapes().filter(isTable));
  const stopListen = editor.store.listen(({ changes }) => applyLiveChanges(page.id, page.noteId, changes), {
    scope: "document",
  });
  return () => {
    stopListen();
    stopChange();
    stopCreate();
    setLivePage(null);
  };
}
