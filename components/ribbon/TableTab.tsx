"use client";

import { Filter, FileDown, List } from "lucide-react";
import type { Editor } from "@tldraw/tldraw";
import { Button } from "@/components/ui/button";
import {
  deleteAtSelection,
  exportCsvTable,
  insertAtSelection,
  selectedIndices,
  setCellType,
  setFilterOn,
  setLinesHidden,
  sortSelection,
} from "@/lib/tables/actions";
import { CELL_TYPES } from "@/lib/tables/cellType";
import { formatNumber } from "@/lib/tables/formula";
import { formatCellValue } from "@/lib/tables/format";
import { summarizeSelection } from "@/lib/tables/formulaEdit";
import { MAX_COLUMNS, MAX_ROWS, getCellDisplay } from "@/lib/tables/grid";
import type { CellType } from "@/lib/tables/styles";
import { useAppStore } from "@/stores/appStore";
import { FormulaBar } from "./FormulaBar";
import { FormatButton, Group, GroupDivider, LineDropdown, TableNameInput, useTableRibbon } from "./tableRibbonParts";

export function TableTab({ editor }: { editor: Editor }) {
  const t = useTableRibbon(editor);
  if (!t) return <div className="flex items-center text-muted-foreground">No table selected.</div>;
  const { shapeId, sel, cols, rows, tableSettings, merges, cells, anchorStyle, anchorType, act } = t;
  const rowCount = selectedIndices(sel.ranges, "row").length;
  const colCount = selectedIndices(sel.ranges, "col").length;

  const summary =
    cells && sel.ranges.some((r) => r.c0 !== r.c1 || r.r0 !== r.r1 || sel.ranges.length > 1)
      ? summarizeSelection(sel.ranges, getCellDisplay(cells, cols, rows, tableSettings.tableId), merges)
      : null;
  const summaryText = summary && [
    ["sum", "Sum", formatCellValue(formatNumber(summary.sum), anchorStyle)],
    ["average", "Average", summary.average === null ? "" : formatCellValue(formatNumber(summary.average), anchorStyle)],
    ["count", "Count", String(summary.count)],
  ];

  return (
    <div className="@container flex items-stretch">
      <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto">
        <Group label="Formulas">
          <FormulaBar editor={editor} shapeId={shapeId} anchor={sel.anchor} />
        </Group>
        <GroupDivider />
        <Group label="Cell type">
          <select
            aria-label="Cell type"
            data-table-format="cellType"
            value={anchorType}
            onChange={(e) => {
              const type = e.target.value as CellType;
              if (type === "dropdown") useAppStore.getState().setDropdownRequest({ shapeId, mode: "apply" });
              else act(() => setCellType(editor, shapeId, type))();
            }}
            className="h-7 rounded-md border border-input bg-transparent px-1 text-xs"
          >
            {CELL_TYPES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          {anchorType === "dropdown" && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-6"
              aria-label="Edit list..."
              title="Edit list..."
              data-table-format="editList"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => useAppStore.getState().setDropdownRequest({ shapeId, mode: "edit" })}
            >
              <List className="h-3.5 w-3.5" />
            </Button>
          )}
        </Group>
        <GroupDivider />
        <Group label="Data">
          <LineDropdown
            label="Sort"
            shapeId={shapeId}
            items={[
              { label: "Sort ascending", run: act(() => sortSelection(editor, shapeId, "asc")), disabled: false },
              { label: "Sort descending", run: act(() => sortSelection(editor, shapeId, "desc")), disabled: false },
            ]}
          />
          <FormatButton
            field="filter"
            label="Filter"
            active={!!tableSettings.filterOn}
            onPress={act(() => setFilterOn(editor, shapeId, !tableSettings.filterOn))}
          >
            <Filter className="h-3.5 w-3.5" />
          </FormatButton>
          <LineDropdown
            label="Hide"
            shapeId={shapeId}
            items={[
              {
                label: "Hide rows",
                run: act(() => setLinesHidden(editor, shapeId, "row", selectedIndices(sel.ranges, "row"), true)),
                disabled: rowCount >= rows,
              },
              {
                label: "Hide columns",
                run: act(() => setLinesHidden(editor, shapeId, "col", selectedIndices(sel.ranges, "col"), true)),
                disabled: colCount >= cols,
              },
              {
                label: "Unhide rows",
                run: act(() => setLinesHidden(editor, shapeId, "row", tableSettings.hiddenRows ?? [], false)),
                disabled: !tableSettings.hiddenRows?.length,
              },
              {
                label: "Unhide columns",
                run: act(() => setLinesHidden(editor, shapeId, "col", tableSettings.hiddenCols ?? [], false)),
                disabled: !tableSettings.hiddenCols?.length,
              },
            ]}
          />
          <FormatButton field="exportCsv" label="Export CSV" active={false} onPress={() => void exportCsvTable(editor, shapeId)}>
            <FileDown className="h-3.5 w-3.5" />
          </FormatButton>
        </Group>
        <GroupDivider />
        <Group label="Rows & columns">
          <LineDropdown
            label="Insert"
            shapeId={shapeId}
            items={[
              { label: "Row above", run: act(() => insertAtSelection(editor, shapeId, "row", false)), disabled: rows >= MAX_ROWS },
              { label: "Row below", run: act(() => insertAtSelection(editor, shapeId, "row", true)), disabled: rows >= MAX_ROWS },
              { label: "Column left", run: act(() => insertAtSelection(editor, shapeId, "col", false)), disabled: cols >= MAX_COLUMNS },
              { label: "Column right", run: act(() => insertAtSelection(editor, shapeId, "col", true)), disabled: cols >= MAX_COLUMNS },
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
        </Group>
        <GroupDivider />
        <Group label="Table">
          <TableNameInput editor={editor} shapeId={shapeId} name={tableSettings.name ?? ""} />
        </Group>
      </div>
      {summaryText && (
        <div
          data-table-summary=""
          title={summaryText.map(([, label, value]) => `${label}: ${value}`).join("  ")}
          className="flex max-w-[40%] shrink-0 items-center gap-3 self-center truncate pl-3 text-xs text-muted-foreground"
        >
          {summaryText.map(([id, label, value]) => (
            <span key={id} className={id === "sum" ? undefined : "hidden @2xl:inline"}>
              {label}: <span data-table-summary-value={id} className="font-medium text-foreground">{value}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
