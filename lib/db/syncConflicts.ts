import { getDb } from "./client";
import { getNoteById, updateNote } from "./notes";
import { getPageById, updatePage } from "./pages";

// Backup of the losing version when pull sync finds a row changed on both sides
// since the last sync, so last-write-wins doesn't silently discard it.

const TABLE = "sync_conflicts";

/** Stored as an opaque JSON blob: it's a backup, not queried by column. */
export async function recordSyncConflict(
  tableName: "folders" | "notes" | "notebooks" | "pages" | "stickyNotes" | "userSettings",
  rowId: string,
  losingRow: unknown,
): Promise<void> {
  const db = await getDb();
  const id = crypto.randomUUID();
  const now = Date.now();

  await db.execute(
    `INSERT INTO ${TABLE} (id, table_name, row_id, losing_data, created_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, tableName, rowId, JSON.stringify(losingRow), now],
  );
}

type SyncConflictRow = {
  id: string;
  table_name: string;
  row_id: string;
  losing_data: string;
  created_at: number;
};

export type SyncConflict = {
  id: string;
  tableName: string;
  rowId: string;
  losingData: unknown;
  createdAt: number;
};

export const BACKUP_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export type Backup = {
  id: string;
  kind: "note" | "page";
  rowId: string;
  title: string;
  createdAt: number;
  losingData: Record<string, unknown>;
};

/** Notes and pages from the last 30 days that belong to the user, newest first. */
export async function listBackups(userId: string): Promise<Backup[]> {
  const db = await getDb();
  const rows = await db.select<SyncConflictRow[]>(
    `SELECT * FROM ${TABLE} WHERE table_name IN ('notes', 'pages') AND created_at >= $1
     ORDER BY created_at DESC`,
    [Date.now() - BACKUP_RETENTION_MS],
  );
  const backups: Backup[] = [];
  for (const row of rows) {
    let data: unknown;
    try {
      data = JSON.parse(row.losing_data);
    } catch {
      continue;
    }
    if (typeof data !== "object" || data === null) continue;
    const record = data as Record<string, unknown>;
    if (record.userId !== userId) continue;
    backups.push({
      id: row.id,
      kind: row.table_name === "pages" ? "page" : "note",
      rowId: row.row_id,
      title: typeof record.title === "string" ? record.title : "",
      createdAt: row.created_at,
      losingData: record,
    });
  }
  return backups;
}

export async function deleteOldBackups(): Promise<void> {
  const db = await getDb();
  await db.execute(`DELETE FROM ${TABLE} WHERE created_at < $1`, [
    Date.now() - BACKUP_RETENTION_MS,
  ]);
}

/**
 * Applies the losing version as an ordinary edit, after backing up what it
 * replaces. Returns false when the original is missing or deleted.
 */
export async function restoreBackup(backup: Backup, userId: string): Promise<boolean> {
  const data = backup.losingData;
  const title = typeof data.title === "string" ? data.title : "";
  const canvasData = (data.canvasData ?? null) as object | null;

  if (backup.kind === "note") {
    const current = await getNoteById(backup.rowId, userId);
    if (!current) return false;
    await recordSyncConflict("notes", backup.rowId, current);
    await updateNote(backup.rowId, {
      title,
      content: (data.content ?? null) as object | null,
      canvasData,
    });
  } else {
    const current = await getPageById(backup.rowId, userId);
    if (!current) return false;
    await recordSyncConflict("pages", backup.rowId, current);
    await updatePage(backup.rowId, { title, canvasData });
  }
  return true;
}

/** Not used by sync itself; for inspection and verification pages. */
export async function getSyncConflicts(
  tableName: "folders" | "notes" | "notebooks" | "pages" | "stickyNotes",
  rowId: string,
): Promise<SyncConflict[]> {
  const db = await getDb();
  const rows = await db.select<SyncConflictRow[]>(
    `SELECT * FROM ${TABLE} WHERE table_name = $1 AND row_id = $2 ORDER BY created_at DESC`,
    [tableName, rowId],
  );
  return rows.map((row) => ({
    id: row.id,
    tableName: row.table_name,
    rowId: row.row_id,
    losingData: JSON.parse(row.losing_data) as unknown,
    createdAt: row.created_at,
  }));
}
