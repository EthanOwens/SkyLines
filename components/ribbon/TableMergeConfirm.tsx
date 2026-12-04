"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { focusTableGrid, performMerge } from "@/lib/tables/actions";
import { useAppStore } from "@/stores/appStore";

// Asks before a merge discards the contents of the cells it covers.
export function TableMergeConfirm() {
  const request = useAppStore((s) => s.mergeRequest);
  const editor = useAppStore((s) => s.activeCanvasEditor);
  const setMergeRequest = useAppStore((s) => s.setMergeRequest);

  function close(confirmed: boolean) {
    if (!request) return;
    setMergeRequest(null);
    if (confirmed && editor) performMerge(editor, request.shapeId, request.range);
    focusTableGrid(request.shapeId);
  }

  return (
    <AlertDialog open={request !== null} onOpenChange={(open) => !open && close(false)}>
      <AlertDialogContent data-table-merge-confirm="">
        <AlertDialogHeader>
          <AlertDialogTitle>Merge cells?</AlertDialogTitle>
          <AlertDialogDescription>
            Merging keeps only the top-left cell&apos;s value. The other cells&apos; contents will be deleted.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-table-merge-cancel="" onClick={() => close(false)}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction data-table-merge-ok="" onClick={() => close(true)}>
            Merge
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
