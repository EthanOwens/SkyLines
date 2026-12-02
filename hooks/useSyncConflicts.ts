"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteOldBackups,
  listBackups,
  restoreBackup,
  type Backup,
} from "@/lib/db/syncConflicts";
import { subscribeDataChange } from "@/lib/db/events";

/** Backups of losing sync versions for the user; prunes old ones on load. */
export function useSyncConflicts(userId: string | undefined, enabled: boolean) {
  const [backups, setBackups] = useState<Backup[]>([]);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    if (!userId) return;
    const myRequestId = ++requestId.current;
    const rows = await listBackups(userId);
    if (myRequestId === requestId.current) setBackups(rows);
  }, [userId]);

  useEffect(() => {
    if (!userId || !enabled) return;
    let cancelled = false;
    void deleteOldBackups()
      .catch((err) => console.error("[useSyncConflicts] prune failed", err))
      .then(() => (cancelled ? undefined : refresh()))
      .catch((err) => console.error("[useSyncConflicts] load failed", err));
    // Conflicts are recorded during pulls, which notify a data change.
    const unsubscribe = subscribeDataChange(() => {
      void refresh().catch((err) =>
        console.error("[useSyncConflicts] load failed", err),
      );
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [userId, enabled, refresh]);

  const restore = useCallback(
    async (backup: Backup): Promise<boolean> => {
      if (!userId) return false;
      const ok = await restoreBackup(backup, userId);
      await refresh();
      return ok;
    },
    [userId, refresh],
  );

  return { backups: userId ? backups : [], restore };
}
