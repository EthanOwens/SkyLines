"use client";

import { useEffect, useRef } from "react";
import type { PointerEvent } from "react";

interface Props {
  /** Current width in px at drag start. */
  getWidth: () => number;
  /** Maps a raw desired width to an allowed one. */
  clamp: (width: number) => number;
  onResize: (width: number) => void;
  /** Called once when a drag ends, with the final width. */
  onCommit: (width: number) => void;
  onReset: () => void;
  label: string;
}

export function ResizeHandle({ getWidth, clamp, onResize, onCommit, onReset, label }: Props) {
  const dragRef = useRef<{ startX: number; startWidth: number; width: number; cleanup: () => void } | null>(null);

  useEffect(() => () => dragRef.current?.cleanup(), []);

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const pointerId = e.pointerId;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // Synthetic pointer events have no active pointer to capture.
    }

    const startWidth = getWidth();
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    function end() {
      const drag = dragRef.current;
      if (!drag) return;
      drag.cleanup();
      onCommit(drag.width);
    }

    function cleanup() {
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      handle.removeEventListener("lostpointercapture", end);
      window.removeEventListener("blur", end);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      dragRef.current = null;
    }

    dragRef.current = { startX: e.clientX, startWidth, width: startWidth, cleanup };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    handle.addEventListener("lostpointercapture", end);
    window.addEventListener("blur", end);
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    drag.width = clamp(drag.startWidth + e.clientX - drag.startX);
    onResize(drag.width);
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      draggable={false}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onDoubleClick={onReset}
      className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none select-none after:absolute after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2 after:bg-transparent hover:after:bg-primary/40"
    />
  );
}
