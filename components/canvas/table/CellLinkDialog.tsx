"use client";

import { useState, type SyntheticEvent } from "react";
import { useValue, type Editor, type TLShapeId } from "@tldraw/tldraw";
import { Unlink } from "lucide-react";
import { useAuthContext } from "@/components/AuthProvider";
import { ReferencePicker } from "@/components/editor/ReferencePicker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatReference, type Reference } from "@/lib/references/format";
import { useResolvedReference } from "@/lib/references/useResolvedReference";
import { focusTableGrid, selectionFor, setCellComment, setCellLink } from "@/lib/tables/actions";
import { cellLinkTarget, normalizeCellLink, normalizeComment } from "@/lib/tables/link";
import { cellKey } from "@/lib/tables/formula";
import type { TableShape } from "../TableShape";
import { useAppStore } from "@/stores/appStore";

// Dialog events bubble through React portals to the host, where tldraw's canvas handlers
// would end the table's edit session.
function stopReactPropagation(e: SyntheticEvent) {
  e.stopPropagation();
}

function anchorCell(editor: Editor, shapeId: TLShapeId) {
  const sel = selectionFor(editor, shapeId);
  const shape = editor.getShape<TableShape>(shapeId);
  if (!sel || !shape) return null;
  return shape.props.styles[cellKey(sel.anchor.col, sel.anchor.row)] ?? {};
}

function LinkBody({ editor, shapeId, close }: { editor: Editor; shapeId: TLShapeId; close: () => void }) {
  const { user } = useAuthContext();
  const current = useValue("cell link", () => anchorCell(editor, shapeId)?.link, [editor, shapeId]);
  const target = cellLinkTarget(current);
  const resolved = useResolvedReference(target?.kind === "reference" ? target.reference : null);
  const [url, setUrl] = useState(target?.kind === "web" ? target.href : "");
  const [search, setSearch] = useState("");
  const [error, setError] = useState(false);

  const save = (link: string) => {
    setCellLink(editor, shapeId, link);
    close();
  };
  const submitUrl = () => {
    const link = normalizeCellLink(url);
    if (!link) setError(true);
    else save(link);
  };
  const pick = (ref: Reference) => save(formatReference(ref));

  return (
    <>
      <DialogHeader>
        <DialogTitle>Link cell</DialogTitle>
        <DialogDescription>Link the selected cells to a note or page, or to a web address.</DialogDescription>
      </DialogHeader>
      {current && (
        <div className="flex items-center gap-2">
          <div className="flex-1 truncate text-sm text-muted-foreground" data-cell-link-current={current}>
            Currently: {target?.kind === "reference" ? (resolved?.title || current) : current}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            data-cell-link-action="remove"
            onClick={() => {
              setCellLink(editor, shapeId, undefined);
              close();
            }}
          >
            <Unlink />
            Remove link
          </Button>
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-2 rounded-lg border bg-muted/30 p-3">
        <h3 className="text-sm font-medium">Web link</h3>
        <div className="flex gap-2">
          <Input
            type="text"
            autoFocus
            data-cell-link-field="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submitUrl();
              }
            }}
            placeholder="https://"
            className="flex-1"
          />
          <Button size="sm" data-cell-link-action="set-url" onClick={submitUrl}>
            Set link
          </Button>
        </div>
        {error && (
          <div role="alert" data-cell-link-error="" className="text-xs text-destructive">
            Enter an http(s) or mailto address, or a skylines:// reference.
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-2 rounded-lg border bg-muted/30 p-3" data-cell-link-picker="">
        <h3 className="text-sm font-medium">In app</h3>
        <Input
          type="text"
          data-cell-link-field="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={'Search (e.g. is:note has:"text")'}
        />
        <ReferencePicker search={search} onPick={pick} userId={user?.uid ?? null} />
      </div>
      <div className="flex justify-end">
        <Button variant="outline" size="sm" data-cell-link-action="cancel" onClick={close}>
          Cancel
        </Button>
      </div>
    </>
  );
}

function CommentBody({ editor, shapeId, close }: { editor: Editor; shapeId: TLShapeId; close: () => void }) {
  const [text, setText] = useState(() => anchorCell(editor, shapeId)?.comment ?? "");
  const save = () => {
    setCellComment(editor, shapeId, normalizeComment(text));
    close();
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Cell comment</DialogTitle>
        <DialogDescription>The comment shows when you hover the cell.</DialogDescription>
      </DialogHeader>
      <textarea
        autoFocus
        rows={4}
        data-cell-comment-field=""
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            save();
          }
        }}
        className="w-full resize-none rounded-md border border-input bg-transparent p-2 text-sm outline-none"
      />
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" data-cell-comment-action="cancel" onClick={close}>
          Cancel
        </Button>
        <Button size="sm" data-cell-comment-action="save" onClick={save}>
          Save
        </Button>
      </div>
    </>
  );
}

// Sets or removes the link or comment of the selected table cell.
export function CellLinkDialog() {
  const request = useAppStore((s) => s.cellLinkRequest);
  const setRequest = useAppStore((s) => s.setCellLinkRequest);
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
          data-cell-link-dialog={request?.mode}
          className="grid-cols-[minmax(0,1fr)] max-h-[90vh] max-w-[calc(100%-1rem)] overflow-y-auto sm:max-w-md"
          finalFocus={false}
        >
          {request && editor && request.mode === "link" && <LinkBody editor={editor} shapeId={request.shapeId} close={close} />}
          {request && editor && request.mode === "comment" && <CommentBody editor={editor} shapeId={request.shapeId} close={close} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
