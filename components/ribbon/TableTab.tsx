"use client";

import { useValue, type Editor, type TLShapeId } from "@tldraw/tldraw";
import { ChevronDown, Eraser } from "lucide-react";
import type { TableShape } from "@/components/canvas/TableShape";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  clearSelection,
  deleteAtSelection,
  focusTableGrid,
  insertAtSelection,
  selectedIndices,
  selectionFor,
  tableGridElement,
} from "@/lib/tables/actions";
import { MAX_COLUMNS, MAX_ROWS } from "@/lib/tables/grid";
import { useAppStore } from "@/stores/appStore";

function Group({ label, children }: { label: string; children?: React.ReactNode }) {
  return (
    <div data-table-group={label} className="flex min-w-10 shrink-0 flex-col items-center justify-between">
      <div className="flex h-7 items-center gap-0.5">{children}</div>
      <span data-table-group-label="" className="text-[10px] leading-none text-muted-foreground">
        {label}
      </span>
    </div>
  );
}

function GroupDivider() {
  return <div className="mx-1.5 h-9 w-px shrink-0 bg-border" />;
}

type LineItem = { label: string; run: () => void; disabled: boolean };

function LineDropdown({ label, shapeId, items }: { label: string; shapeId: TLShapeId; items: LineItem[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" aria-label={label}>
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

export function TableTab({ editor }: { editor: Editor }) {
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

  const sel = shapeId ? selectionFor(editor, shapeId) : null;
  if (!shapeId || !sel) {
    return <div className="flex items-center text-muted-foreground">No table selected.</div>;
  }
  const rowCount = selectedIndices(sel.ranges, "row").length;
  const colCount = selectedIndices(sel.ranges, "col").length;

  const act = (run: () => void) => () => {
    run();
    focusTableGrid(shapeId);
  };

  return (
    <div className="flex items-stretch overflow-x-auto">
      <Group label="Format" />
      <GroupDivider />
      <Group label="Cell type" />
      <GroupDivider />
      <Group label="Data" />
      <GroupDivider />
      <Group label="Formulas" />
      <GroupDivider />
      <Group label="Table">
        <LineDropdown
          label="Insert"
          shapeId={shapeId}
          items={[
            {
              label: "Row above",
              run: act(() => insertAtSelection(editor, shapeId, "row", false)),
              disabled: rows >= MAX_ROWS,
            },
            {
              label: "Row below",
              run: act(() => insertAtSelection(editor, shapeId, "row", true)),
              disabled: rows >= MAX_ROWS,
            },
            {
              label: "Column left",
              run: act(() => insertAtSelection(editor, shapeId, "col", false)),
              disabled: cols >= MAX_COLUMNS,
            },
            {
              label: "Column right",
              run: act(() => insertAtSelection(editor, shapeId, "col", true)),
              disabled: cols >= MAX_COLUMNS,
            },
          ]}
        />
        <LineDropdown
          label="Delete"
          shapeId={shapeId}
          items={[
            {
              label: rowCount > 1 ? "Rows" : "Row",
              run: act(() => deleteAtSelection(editor, shapeId, "row")),
              disabled: rowCount >= rows,
            },
            {
              label: colCount > 1 ? "Columns" : "Column",
              run: act(() => deleteAtSelection(editor, shapeId, "col")),
              disabled: colCount >= cols,
            },
          ]}
        />
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label="Clear"
                onMouseDown={(e) => e.preventDefault()}
                onClick={act(() => clearSelection(editor, shapeId))}
              >
                <Eraser className="h-3.5 w-3.5" />
              </Button>
            }
          />
          <TooltipContent>Clear cells</TooltipContent>
        </Tooltip>
      </Group>
    </div>
  );
}
