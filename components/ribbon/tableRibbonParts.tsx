"use client";

import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { useValue, type Editor, type TLShapeId } from "@tldraw/tldraw";
import { ChevronDown } from "lucide-react";
import { HexColorInput, HexColorPicker } from "react-colorful";
import type { TableShape } from "@/components/canvas/TableShape";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { NOTE_COLOR_SLOTS, getNotePaletteSize, noteColorVar } from "@/lib/colors/noteColors";
import { focusTableGrid, selectionFor, setTableName, tableGridElement } from "@/lib/tables/actions";
import { resolveCellType } from "@/lib/tables/cellType";
import { cellKey } from "@/lib/tables/formula";
import { useTableIndexVersion } from "@/lib/tables/index";
import { TABLE_PRESETS, cssColor, presetColors, presetFor, type TableSettings } from "@/lib/tables/styles";
import type { Merge } from "@/lib/tables/merges";
import { useAppStore } from "@/stores/appStore";

export function Group({ label, children }: { label: string; children?: React.ReactNode }) {
  return (
    <div data-table-group={label} className="flex shrink-0 flex-col items-center justify-between gap-1 px-0.5">
      <div className="flex h-7 items-center gap-0.5">{children}</div>
      <span data-table-group-label="" className="text-[10px] leading-none text-muted-foreground">
        {label}
      </span>
    </div>
  );
}

export function GroupDivider() {
  return <div className="mx-0.5 h-9 w-px shrink-0 self-center bg-border/60" />;
}

// Bordered strip that makes a few related buttons read as one control.
export function Segmented({ children }: { children: React.ReactNode }) {
  return <div className="flex h-7 items-center gap-px rounded-md border border-input p-px">{children}</div>;
}

// The table's name, which other tables' formulas use (`Name!A1`). A name another table has is refused.
export function TableNameInput({ editor, shapeId, name }: { editor: Editor; shapeId: TLShapeId; name: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [refused, setRefused] = useState<"empty" | "taken" | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const result = setTableName(editor, shapeId, draft);
    setRefused(result === "ok" ? null : result);
  };
  return (
    <input
      data-table-name-input=""
      aria-label="Table name"
      aria-invalid={refused !== null}
      title={refused === "taken" ? "Another table already has that name" : refused === "empty" ? "A table needs a name" : "Table name"}
      spellCheck={false}
      value={draft ?? name}
      onFocus={() => setRefused(null)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") {
          e.preventDefault();
          setDraft(null);
          e.currentTarget.blur();
        }
      }}
      className="h-7 w-20 rounded-md border border-input bg-transparent px-1.5 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring aria-invalid:border-destructive"
    />
  );
}

type LineItem = { label: string; run: () => void; disabled: boolean };

export function LineDropdown({
  label,
  shapeId,
  items,
  format,
}: {
  label: string;
  shapeId: TLShapeId;
  items: LineItem[];
  format?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" aria-label={label} data-table-format={format}>
            {label}
            <ChevronDown className="h-2.5 w-2.5" />
          </Button>
        }
      />
      {/* The closing menu would otherwise move focus to its trigger and off the grid. */}
      <DropdownMenuContent align="start" className="w-auto min-w-36" finalFocus={() => tableGridElement(shapeId)}>
        {items.map((item) => (
          <DropdownMenuItem
            key={item.label}
            data-table-ribbon-item={item.label}
            disabled={item.disabled}
            onClick={item.run}
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function FormatButton({
  field,
  label,
  active,
  disabled,
  onPress,
  className,
  children,
}: {
  field: string;
  label: string;
  active: boolean;
  disabled?: boolean;
  onPress: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={active ? "secondary" : "ghost"}
            size="icon"
            className={className ?? "h-7 w-6"}
            aria-label={label}
            aria-pressed={active}
            disabled={disabled}
            data-table-format={field}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onPress}
          >
            {children}
          </Button>
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

// Palette swatches, "None" and a custom color applied with one button so it is one undo step.
export function ColorDropdown({
  field,
  label,
  value,
  icon,
  onPick,
}: {
  field: string;
  label: string;
  value: string | undefined;
  icon: React.ReactNode;
  onPick: (color: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("#3b82f6");
  const slots = NOTE_COLOR_SLOTS.slice(0, getNotePaletteSize());
  const pick = (color: string | undefined) => {
    setOpen(false);
    onPick(color);
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-1.5"
            aria-label={label}
            data-table-format={field}
            onMouseDown={(e) => e.preventDefault()}
          >
            <span className="flex flex-col items-center">
              {icon}
              <span
                className="mt-px h-0.5 w-3.5 rounded-full border border-border"
                style={{ background: value ? cssColor(value) : "transparent" }}
              />
            </span>
          </Button>
        }
      />
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={4} className="isolate z-50">
          <Popover.Popup
            data-table-color-popup={field}
            className="flex w-48 flex-col gap-2 rounded-lg bg-popover p-2 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none"
          >
            <div className="grid grid-cols-4 gap-1">
              {slots.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  data-table-color={slot}
                  aria-label={slot}
                  className="h-6 w-6 rounded-full border border-border"
                  style={{ background: noteColorVar(slot) }}
                  onClick={() => pick(slot)}
                />
              ))}
            </div>
            <button
              type="button"
              data-table-color="none"
              className="rounded-md px-2 py-1 text-left text-xs hover:bg-accent"
              onClick={() => pick(undefined)}
            >
              None
            </button>
            <div className="flex flex-col gap-1.5 border-t border-border pt-2">
              <HexColorPicker color={custom} onChange={setCustom} style={{ width: "100%", height: 100 }} />
              <div className="flex items-center gap-1.5">
                <HexColorInput
                  color={custom}
                  onChange={setCustom}
                  prefixed
                  data-table-color-hex=""
                  className="h-7 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2 text-xs outline-none"
                />
                <button
                  type="button"
                  data-table-color="custom"
                  className="h-7 rounded-md border border-input px-2 text-xs hover:bg-accent"
                  onClick={() => pick(custom.toLowerCase())}
                >
                  Apply
                </button>
              </div>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function PresetPreview({ id }: { id: string }) {
  const colors = presetColors(id);
  return (
    <span className="flex h-4 w-8 shrink-0 flex-col overflow-hidden rounded-sm border border-border">
      <span className="flex-1" style={{ background: colors.header }} />
      <span className="flex-1" style={{ background: colors.stripeA }} />
      <span className="flex-1" style={{ background: colors.stripeB }} />
    </span>
  );
}

export function PresetDropdown({
  shapeId,
  preset,
  onPick,
}: {
  shapeId: TLShapeId;
  preset: string | undefined;
  onPick: (id: string) => void;
}) {
  const current = presetFor(preset);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            aria-label="Table style"
            data-table-format="stylePreset"
            data-table-style-preset={current.id}
          >
            <PresetPreview id={current.id} />
            <ChevronDown className="h-2.5 w-2.5" />
          </Button>
        }
      />
      <DropdownMenuContent align="start" className="w-auto min-w-36" finalFocus={() => tableGridElement(shapeId)}>
        {TABLE_PRESETS.map((p) => (
          <DropdownMenuItem key={p.id} data-table-style-preset-item={p.id} onClick={() => onPick(p.id)}>
            <PresetPreview id={p.id} />
            {p.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function useTableRibbon(editor: Editor) {
  useTableIndexVersion();
  const activeTable = useAppStore((s) => s.activeTable);
  const shapeId = activeTable?.shapeId ?? null;
  const cols = useValue(
    "table tab: column count",
    () => (shapeId ? editor.getShape<TableShape>(shapeId)?.props.colWidths.length : undefined) ?? 0,
    [editor, shapeId],
  );
  const rows = useValue(
    "table tab: row count",
    () => (shapeId ? editor.getShape<TableShape>(shapeId)?.props.rowHeights.length : undefined) ?? 0,
    [editor, shapeId],
  );
  const styles = useValue(
    "table tab: styles",
    () => (shapeId ? editor.getShape<TableShape>(shapeId)?.props.styles : undefined),
    [editor, shapeId],
  );
  const tableSettings: TableSettings =
    useValue(
      "table tab: settings",
      () => (shapeId ? editor.getShape<TableShape>(shapeId)?.props.settings : undefined),
      [editor, shapeId],
    ) ?? {};
  const merges: readonly Merge[] =
    useValue(
      "table tab: merges",
      () => (shapeId ? editor.getShape<TableShape>(shapeId)?.props.settings.merges : undefined),
      [editor, shapeId],
    ) ?? [];
  const cells = useValue(
    "table tab: cells",
    () => (shapeId ? editor.getShape<TableShape>(shapeId)?.props.cells : undefined),
    [editor, shapeId],
  );

  const sel = shapeId ? selectionFor(editor, shapeId) : null;
  if (!shapeId || !sel) return null;

  const anchorStyle = styles?.[cellKey(sel.anchor.col, sel.anchor.row)];
  const anchorType = resolveCellType(
    anchorStyle,
    tableSettings.columnTypes,
    tableSettings.headerRow,
    sel.anchor.col,
    sel.anchor.row,
  );
  const act = (run: () => void) => () => {
    run();
    focusTableGrid(shapeId);
  };
  return { shapeId, sel, cols, rows, styles, tableSettings, merges, cells, anchorStyle, anchorType, act };
}
