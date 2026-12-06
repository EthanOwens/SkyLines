// Index of every table in the account, so formulas can read tables on other pages and other
// notes. Built read-only from SQLite on first use; the open page feeds it live from the
// editor, and pulled or deleted pages are folded in as they change.

import { useSyncExternalStore } from "react";
import type { Editor, TLShapeId } from "@tldraw/tldraw";
import { subscribeDataChange } from "@/lib/db/events";
import { getNoteRowById } from "@/lib/db/notes";
import { getLivePageStamps, getPageById, getPageRowById, getTablePages, updatePage } from "@/lib/db/pages";
import { useAppStore } from "@/stores/appStore";
import type { Page } from "@/types";
import type { CellMap, TableData, TableEnv } from "./formula.ts";
import { rewriteExternalRefs, type LineOp } from "./grid.ts";
import { defaultTableName, legacyTableId, linkTableEnv, referencedTableIds, sameTableName } from "./tableRefs.ts";

export type IndexedTable = {
  tableId: string;
  name: string;
  noteId: string;
  pageId: string;
  shapeId: string;
  data: TableData;
  // Saved without an id: the id is derived from the page and shape, and the name is a default
  // that is only written to the page once a formula refers to the table.
  legacy: boolean;
  // Ids of the tables this one's formulas refer to.
  refs: string[];
};

// The part of a table shape record the index reads, from the editor or from a saved snapshot.
export type TableShapeLike = {
  id: string;
  props: { cells?: CellMap; colWidths?: number[]; rowHeights?: number[]; settings?: { tableId?: string; name?: string } };
};

const tables = new Map<string, IndexedTable>();
const byPage = new Map<string, Set<string>>();
// target table id -> ids of the tables whose formulas refer to it
const referrers = new Map<string, Set<string>>();
// updated_at of every live page already read, to find pages that changed behind our back
const seen = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;
let ready = false;
let loading: Promise<void> | null = null;
let userId: string | null = null;
let livePageId: string | null = null;
// Set when a put or removal changed the index; flush() turns it into one notification.
let pendingChange = false;
let nameMap: { version: number; byName: Map<string, string> } | null = null;

function bump() {
  version++;
  for (const listener of listeners) listener();
}

function linkRefs(entry: IndexedTable, on: boolean) {
  for (const target of entry.refs) {
    const set = referrers.get(target) ?? new Set<string>();
    if (on) set.add(entry.tableId);
    else set.delete(entry.tableId);
    if (set.size) referrers.set(target, set);
    else referrers.delete(target);
  }
}

function removeEntry(id: string) {
  const entry = tables.get(id);
  if (!entry) return;
  linkRefs(entry, false);
  byPage.get(entry.pageId)?.delete(id);
  tables.delete(id);
}

const ownerKey = (pageId: string, shapeId: string) => `${pageId}/${shapeId}`;

// Returns the table's id, or null when the shape isn't indexed (another table owns its id).
function putEntry(pageId: string, noteId: string, shape: TableShapeLike): string | null {
  const settings = shape.props.settings;
  const legacy = !settings?.tableId;
  const tableId = settings?.tableId ?? legacyTableId(pageId, shape.id);
  let name = settings?.name ?? "";
  const cells = shape.props.cells ?? {};
  const cols = shape.props.colWidths?.length ?? 0;
  const rows = shape.props.rowHeights?.length ?? 0;
  const prev = tables.get(tableId);
  // Two shapes carrying one id (a copy made by an older build): the smaller owner key keeps it.
  if (prev && ownerKey(prev.pageId, prev.shapeId) < ownerKey(pageId, shape.id)) return null;
  if (legacy && !name) {
    name = prev?.legacy && prev.name ? prev.name : defaultTableName(takenTableNames(null, shape.id));
  }
  const same =
    prev &&
    prev.data.cells === cells &&
    prev.data.cols === cols &&
    prev.data.rows === rows &&
    prev.name === name &&
    prev.pageId === pageId &&
    prev.noteId === noteId &&
    prev.shapeId === shape.id;
  if (!same) {
    if (prev) removeEntry(tableId);
    const entry: IndexedTable = {
      tableId,
      name,
      noteId,
      pageId,
      shapeId: shape.id,
      data: { cells, cols, rows },
      legacy,
      refs: referencedTableIds(cells),
    };
    tables.set(tableId, entry);
    linkRefs(entry, true);
    const set = byPage.get(pageId) ?? new Set<string>();
    set.add(tableId);
    byPage.set(pageId, set);
    pendingChange = true;
  }
  return tableId;
}

// Replaces everything the index knows about one page.
export function setPageTables(pageId: string, noteId: string, shapes: TableShapeLike[]) {
  const next = new Set<string>();
  for (const shape of shapes) {
    const id = putEntry(pageId, noteId, shape);
    if (id) next.add(id);
  }
  for (const id of [...(byPage.get(pageId) ?? [])]) {
    if (next.has(id)) continue;
    removeEntry(id);
    pendingChange = true;
  }
  flush();
}

function flush() {
  if (!pendingChange) return;
  pendingChange = false;
  bump();
}

type ShapeRecordLike = TableShapeLike & { typeName?: string; type?: string };
const isTableRecord = (r: unknown): r is ShapeRecordLike => {
  const rec = r as ShapeRecordLike | null;
  return !!rec && rec.typeName === "shape" && rec.type === "table";
};

// Folds the editor's own store changes into the index.
export function applyLiveChanges(
  pageId: string,
  noteId: string,
  changes: { added: Record<string, unknown>; updated: Record<string, [unknown, unknown]>; removed: Record<string, unknown> },
) {
  for (const record of Object.values(changes.removed)) {
    if (!isTableRecord(record)) continue;
    const id = record.props.settings?.tableId;
    if (id && tables.get(id)?.shapeId === record.id) {
      removeEntry(id);
      pendingChange = true;
    }
  }
  for (const record of [...Object.values(changes.added), ...Object.values(changes.updated).map(([, to]) => to)]) {
    if (isTableRecord(record)) putEntry(pageId, noteId, record);
  }
  flush();
}

export function tableShapesOf(canvasData: unknown): TableShapeLike[] {
  const store = (canvasData as { document?: { store?: Record<string, unknown> } } | null)?.document?.store;
  return store ? Object.values(store).filter(isTableRecord) : [];
}

// While a page is open its tables come from the editor, so reads from SQLite skip it.
export function setLivePage(pageId: string | null) {
  livePageId = pageId;
}

function dropPage(pageId: string) {
  const ids = [...(byPage.get(pageId) ?? [])];
  for (const id of ids) removeEntry(id);
  byPage.delete(pageId);
  seen.delete(pageId);
  if (ids.length) bump();
}

function applyRow(pageId: string, row: Page | null) {
  if (pageId === livePageId) return;
  if (!row || row.deletedAt) {
    dropPage(pageId);
    return;
  }
  seen.set(pageId, row.updatedAt);
  setPageTables(pageId, row.noteId, tableShapesOf(row.canvasData));
}

async function refreshFromDb() {
  if (!userId) return;
  const stamps = await getLivePageStamps(userId);
  const live = new Map(stamps.map((s) => [s.id, s.updatedAt]));
  for (const pageId of [...byPage.keys(), ...seen.keys()]) {
    if (pageId !== livePageId && !live.has(pageId)) dropPage(pageId);
  }
  for (const [pageId, updatedAt] of live) {
    if (pageId === livePageId || seen.get(pageId) === updatedAt) continue;
    applyRow(pageId, await getPageById(pageId, userId));
  }
}

let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribeData: (() => void) | null = null;

// Reads every page once and keeps the index current. Safe to call repeatedly.
export function ensureTableIndex(forUserId: string): Promise<void> {
  if (userId === forUserId && loading) return loading;
  userId = forUserId;
  tables.clear();
  byPage.clear();
  referrers.clear();
  seen.clear();
  ready = false;
  unsubscribeData?.();
  unsubscribeData = subscribeDataChange(() => {
    if (!ready) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshFromDb().catch((e) => console.error("[tables] could not refresh the table index", e));
    }, 400);
  });
  const mine = forUserId;
  loading = (async () => {
    const [pages, stamps] = await Promise.all([getTablePages(mine), getLivePageStamps(mine)]);
    if (userId !== mine) return;
    for (const stamp of stamps) seen.set(stamp.id, stamp.updatedAt);
    for (const page of pages) applyRow(page.id, page);
    ready = true;
    bump();
  })().catch((e) => {
    console.error("[tables] could not build the table index", e);
    loading = null;
  });
  return loading;
}

// A pulled page: re-read its row, whatever the pull decided.
export async function refreshTablePage(pageId: string, forUserId: string) {
  if (userId !== forUserId || (!ready && !loading)) return;
  await loading;
  applyRow(pageId, await getPageById(pageId, forUserId));
}

export const tableEnv: TableEnv = {
  byId: (id) => tables.get(id)?.data ?? null,
  byName: (name) => {
    if (nameMap?.version !== version) {
      nameMap = { version, byName: new Map() };
      for (const t of tables.values()) {
        const key = t.name.trim().toLowerCase();
        if (key && !nameMap.byName.has(key)) nameMap.byName.set(key, t.tableId);
      }
    }
    const id = nameMap.byName.get(name.trim().toLowerCase());
    const hit = id && tables.get(id);
    return hit ? { id: hit.tableId, data: hit.data } : null;
  },
  nameOf: (id) => {
    const hit = tables.get(id);
    return hit ? hit.name : ready ? null : undefined;
  },
};

linkTableEnv(tableEnv, () => version);

export function useTableIndexVersion() {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => version,
    () => 0,
  );
}

type TableShapeRecord = TableShapeLike & { id: TLShapeId; type: string };
const tablesOn = (editor: Editor) => editor.getCurrentPageShapes().filter((s) => s.type === "table") as unknown as TableShapeRecord[];

// Every table name in use, except the shape's own, for uniqueness checks.
export function takenTableNames(editor: Editor | null, exceptShapeId?: string): string[] {
  const names: string[] = [];
  for (const t of tables.values()) if (t.shapeId !== exceptShapeId && t.name) names.push(t.name);
  if (editor) {
    for (const s of tablesOn(editor)) {
      const name = s.props.settings?.name;
      if (s.id !== exceptShapeId && name) names.push(name);
    }
  }
  return names;
}

// True when another table already carries this id. A new shape ("create") loses to any other;
// when a page is opened, the smaller owner key keeps the id, so every device decides alike.
export function tableIdClaimed(
  editor: Editor | null,
  tableId: string,
  pageId: string,
  shapeId: string,
  mode: "create" | "open",
): boolean {
  const mine = ownerKey(pageId, shapeId);
  const beats = (other: string) => mode === "create" || other < mine;
  const entry = tables.get(tableId);
  if (entry && ownerKey(entry.pageId, entry.shapeId) !== mine && beats(ownerKey(entry.pageId, entry.shapeId))) return true;
  return (
    !!editor &&
    tablesOn(editor).some((s) => s.id !== shapeId && s.props.settings?.tableId === tableId && beats(ownerKey(pageId, s.id)))
  );
}

export function isTableNameTaken(editor: Editor | null, name: string, exceptShapeId?: string): boolean {
  return takenTableNames(editor, exceptShapeId).some((taken) => sameTableName(taken, name));
}

// Rewrites formulas elsewhere that refer to `targetId` after a line edit to it. Tables on the
// open page change in the caller's undo step; other pages are saved directly and aren't undoable from here.
export async function rewriteReferrers(editor: Editor, targetId: string, ops: LineOp[]) {
  const rewrite = (cells: CellMap): CellMap | null => {
    let current = cells;
    let changed = false;
    for (const op of ops) {
      const next = rewriteExternalRefs(current, targetId, op);
      if (next) {
        current = next;
        changed = true;
      }
    }
    return changed ? current : null;
  };

  const updates: { id: TLShapeId; type: "table"; props: { cells: CellMap } }[] = [];
  for (const shape of tablesOn(editor)) {
    if (shape.props.settings?.tableId === targetId) continue;
    const cells = rewrite(shape.props.cells ?? {});
    if (cells) updates.push({ id: shape.id, type: "table", props: { cells } });
  }
  if (updates.length) editor.updateShapes(updates);

  await loading;
  const pageIds = new Set<string>();
  for (const id of referrers.get(targetId) ?? []) {
    const entry = tables.get(id);
    if (entry && entry.pageId !== livePageId) pageIds.add(entry.pageId);
  }
  const failed: string[] = [];
  for (const pageId of pageIds) {
    try {
      await editTableRecords(pageId, (record) => {
        const cells = rewrite(record.props.cells ?? {});
        if (cells) record.props.cells = cells;
        return !!cells;
      });
    } catch (e) {
      console.error("[tables] could not update references on a page", e);
      failed.push(await noteTitleOfPage(pageId));
    }
  }
  if (failed.length) throw new Error(`Couldn't update references in ${failed.join(", ")}`);
}

async function noteTitleOfPage(pageId: string): Promise<string> {
  const noteId = [...tables.values()].find((t) => t.pageId === pageId)?.noteId;
  const note = noteId && userId ? await getNoteRowById(noteId, userId).catch(() => null) : null;
  return note?.title || "another note";
}

// Writes the id and name of tables whose formulas now refer to them, which until then exist
// only as derived values. The open page is saved by the edit that added the reference.
export async function persistLegacyIdentities(ids: string[]) {
  const wanted = new Map<string, Map<string, IndexedTable>>();
  for (const id of ids) {
    const entry = tables.get(id);
    if (!entry?.legacy || entry.pageId === livePageId) continue;
    const onPage = wanted.get(entry.pageId) ?? new Map<string, IndexedTable>();
    onPage.set(entry.shapeId, entry);
    wanted.set(entry.pageId, onPage);
  }
  const failed: string[] = [];
  for (const [pageId, entries] of wanted) {
    try {
      await editTableRecords(pageId, (record) => {
        const entry = entries.get(record.id);
        // A record from before settings existed is migrated on load, which would drop what's written here.
        if (!entry || !record.props.settings) return false;
        record.props.settings = { ...record.props.settings, tableId: entry.tableId, name: entry.name };
        return true;
      });
    } catch (e) {
      console.error("[tables] could not save a table's identity", e);
      failed.push(await noteTitleOfPage(pageId));
    }
  }
  if (failed.length) throw new Error(`Couldn't save the referenced table in ${failed.join(", ")}`);
}

// Edits the table records of a saved page; saves it (so it syncs) only when `edit` changed one.
async function editTableRecords(pageId: string, edit: (record: TableShapeLike) => boolean) {
  if (!userId) return;
  const row = await getPageRowById(pageId, userId);
  if (!row?.canvasData || row.deletedAt) return;
  const snapshot = structuredClone(row.canvasData) as { document?: { store?: Record<string, unknown> } };
  let changed = false;
  for (const record of tableShapesOf(snapshot)) changed = edit(record) || changed;
  if (!changed) return;
  await updatePage(pageId, { canvasData: snapshot });
  const saved = await getPageRowById(pageId, userId);
  applyRow(pageId, saved);
  // The open note keeps its pages' snapshots in the store; a later page switch loads from there.
  const state = useAppStore.getState();
  if (saved && state.pages.some((p) => p.id === pageId)) {
    state.setPages(state.pages.map((p) => (p.id === pageId ? { ...p, canvasData: snapshot, updatedAt: saved.updatedAt } : p)));
  }
}

// Read-only view for testing in the running app.
if (typeof window !== "undefined") {
  Object.defineProperty(window, "__tableIndex", {
    get: () => ({
      ready,
      version,
      livePageId,
      tables: [...tables.values()].map(({ data, ...rest }) => ({ ...rest, cols: data.cols, rows: data.rows })),
    }),
    configurable: true,
  });
}
