import { getCleanSyncedNoteIds, softDeleteNotesFromReconcile } from "@/lib/db/notes";
import { getCleanSyncedPageIds, softDeletePagesFromReconcile } from "@/lib/db/pages";

// After the first server snapshot, local rows that are clean and synced but
// absent from the server were deleted there (Empty history) and the pull never
// sees "removed" events. Soft-delete them locally; no Firestore write happens.

const MASS_DELETE_MIN_ROWS = 5;

export type ReconcileTarget = {
  name: "notes" | "pages";
  userId: string;
  /** Every doc id in the first server snapshot. */
  serverIds: Set<string>;
};

export async function reconcileCollection(target: ReconcileTarget): Promise<void> {
  const { name, userId, serverIds } = target;
  const cleanIds = name === "notes" ? await getCleanSyncedNoteIds(userId) : await getCleanSyncedPageIds(userId);
  const missing = cleanIds.filter((id) => !serverIds.has(id));
  if (missing.length === 0) return;

  if (serverIds.size === 0) {
    console.warn(`[sync/reconcile] skipped ${name}: server returned no documents but ${cleanIds.length} clean local rows exist`);
    return;
  }
  if (missing.length > MASS_DELETE_MIN_ROWS && missing.length > cleanIds.length / 2) {
    console.warn(`[sync/reconcile] skipped ${name}: would remove ${missing.length} of ${cleanIds.length} clean local rows`);
    return;
  }

  if (name === "notes") await softDeleteNotesFromReconcile(missing);
  else await softDeletePagesFromReconcile(missing);
  console.log(`[sync/reconcile] soft-deleted ${missing.length} ${name} missing from the server`);
}
