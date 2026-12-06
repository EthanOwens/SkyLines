"use client";

import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { useValue, type Editor, type TLShapeId } from "@tldraw/tldraw";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  Bold,
  ChevronDown,
  Eraser,
  FileDown,
  Filter,
  Italic,
  List,
  MoveLeft,
  MoveRight,
  PaintBucket,
  PanelTop,
  Rows3,
  Strikethrough,
  TableCellsMerge,
  TableCellsSplit,
  Type,
  WrapText,
} from "lucide-react";
import { HexColorInput, HexColorPicker } from "react-colorful";
import type { TableShape } from "@/components/canvas/TableShape";
import { Button } from "@/components/ui/button";
import { ConditionalFormattingDialog } from "./ConditionalFormattingDialog";
import { FormulaBar } from "./FormulaBar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { NOTE_COLOR_SLOTS, getNotePaletteSize, noteColorVar } from "@/lib/colors/noteColors";
import {
  applyStyle,
  clearSelection,
  deleteAtSelection,
  exportCsvTable,
  focusTableGrid,
  insertAtSelection,
  mergeSelection,
  selectedIndices,
  selectionFor,
  setBorders,
  setCellType,
  setFilterOn,
  setLinesHidden,
  setNumberFormat,
  setTableName,
  setTableStyle,
  sortSelection,
  stepDecimals,
  tableGridElement,
  toggleStyle,
  toggleWrap,
  unmergeSelection,
} from "@/lib/tables/actions";
import { CELL_TYPES, resolveCellType } from "@/lib/tables/cellType";
import { cellKey, formatNumber } from "@/lib/tables/formula";
import { NUMBER_FORMATS, formatCellValue } from "@/lib/tables/format";
import { summarizeSelection } from "@/lib/tables/formulaEdit";
import { MAX_COLUMNS, MAX_ROWS, getCellDisplay } from "@/lib/tables/grid";
import { useTableIndexVersion } from "@/lib/tables/index";
import { mergeTarget, removeMergesIn, type Merge } from "@/lib/tables/merges";
import {
  DEFAULT_FONT_SIZE,
  FONT_SIZES,
  TABLE_PRESETS,
  cssColor,
  presetColors,
  presetFor,
  type CellStyle,
  type CellType,
  type TableSettings,
} from "@/lib/tables/styles";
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

// The table's name, which other tables' formulas use (`Name!A1`). A name another table has is refused.
function TableNameInput({ editor, shapeId, name }: { editor: Editor; shapeId: TLShapeId; name: string }) {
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

function LineDropdown({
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

function FormatButton({
  field,
  label,
  active,
  disabled,
  onPress,
  children,
}: {
  field: string;
  label: string;
  active: boolean;
  disabled?: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={active ? "secondary" : "ghost"}
            size="icon"
            className="h-7 w-7"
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
function ColorDropdown({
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
            className="h-7 gap-1 px-1.5"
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
            <ChevronDown className="h-2.5 w-2.5" />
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

function FormatGroup({
  editor,
  shapeId,
  style,
  cellType,
  canMerge,
  canUnmerge,
  act,
  onConditional,
}: {
  editor: Editor;
  shapeId: TLShapeId;
  style: CellStyle;
  cellType: CellType;
  canMerge: boolean;
  canUnmerge: boolean;
  act: (run: () => void) => () => void;
  onConditional: () => void;
}) {
  const align = (field: "hAlign" | "vAlign", value: "left" | "center" | "right" | "top" | "middle" | "bottom") =>
    act(() => applyStyle(editor, shapeId, { [field]: style[field] === value ? undefined : value }));
  return (
    <Group label="Format">
      <FormatButton field="bold" label="Bold" active={!!style.bold} onPress={act(() => toggleStyle(editor, shapeId, "bold"))}>
        <Bold className="h-3.5 w-3.5" />
      </FormatButton>
      <FormatButton field="italic" label="Italic" active={!!style.italic} onPress={act(() => toggleStyle(editor, shapeId, "italic"))}>
        <Italic className="h-3.5 w-3.5" />
      </FormatButton>
      <FormatButton field="strike" label="Strikethrough" active={!!style.strike} onPress={act(() => toggleStyle(editor, shapeId, "strike"))}>
        <Strikethrough className="h-3.5 w-3.5" />
      </FormatButton>
      <select
        aria-label="Font size"
        data-table-format="fontSize"
        value={style.fontSize ?? DEFAULT_FONT_SIZE}
        onChange={(e) => {
          const size = Number(e.target.value);
          act(() => applyStyle(editor, shapeId, { fontSize: size === DEFAULT_FONT_SIZE ? undefined : size }))();
        }}
        className="h-7 rounded-md border border-input bg-transparent px-1 text-xs"
      >
        {(FONT_SIZES.includes(style.fontSize ?? DEFAULT_FONT_SIZE)
          ? FONT_SIZES
          : [...FONT_SIZES, style.fontSize!].sort((a, b) => a - b)
        ).map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
      </select>
      <ColorDropdown
        field="color"
        label="Text color"
        value={style.color}
        icon={<Type className="h-3.5 w-3.5" />}
        onPick={(color) => act(() => applyStyle(editor, shapeId, { color }))()}
      />
      <ColorDropdown
        field="fill"
        label="Fill color"
        value={style.fill}
        icon={<PaintBucket className="h-3.5 w-3.5" />}
        onPick={(fill) => act(() => applyStyle(editor, shapeId, { fill }))()}
      />
      <FormatButton field="hAlign-left" label="Align left" active={style.hAlign === "left"} onPress={align("hAlign", "left")}>
        <AlignLeft className="h-3.5 w-3.5" />
      </FormatButton>
      <FormatButton field="hAlign-center" label="Align center" active={style.hAlign === "center"} onPress={align("hAlign", "center")}>
        <AlignCenter className="h-3.5 w-3.5" />
      </FormatButton>
      <FormatButton field="hAlign-right" label="Align right" active={style.hAlign === "right"} onPress={align("hAlign", "right")}>
        <AlignRight className="h-3.5 w-3.5" />
      </FormatButton>
      <FormatButton field="vAlign-top" label="Align top" active={style.vAlign === "top"} onPress={align("vAlign", "top")}>
        <AlignVerticalJustifyStart className="h-3.5 w-3.5" />
      </FormatButton>
      <FormatButton field="vAlign-middle" label="Align middle" active={style.vAlign === "middle"} onPress={align("vAlign", "middle")}>
        <AlignVerticalJustifyCenter className="h-3.5 w-3.5" />
      </FormatButton>
      <FormatButton field="vAlign-bottom" label="Align bottom" active={style.vAlign === "bottom"} onPress={align("vAlign", "bottom")}>
        <AlignVerticalJustifyEnd className="h-3.5 w-3.5" />
      </FormatButton>
      <FormatButton field="wrap" label="Wrap text" active={!!style.wrap} onPress={act(() => toggleWrap(editor, shapeId))}>
        <WrapText className="h-3.5 w-3.5" />
      </FormatButton>
      <FormatButton field="merge" label="Merge cells" active={false} disabled={!canMerge} onPress={act(() => mergeSelection(editor, shapeId))}>
        <TableCellsMerge className="h-3.5 w-3.5" />
      </FormatButton>
      <FormatButton field="unmerge" label="Unmerge cells" active={false} disabled={!canUnmerge} onPress={act(() => unmergeSelection(editor, shapeId))}>
        <TableCellsSplit className="h-3.5 w-3.5" />
      </FormatButton>
      <select
        aria-label="Number format"
        data-table-format="numFmt"
        value={style.numFmt ?? (cellType === "date" ? "date-long" : "general")}
        onChange={(e) => act(() => setNumberFormat(editor, shapeId, e.target.value))()}
        className="h-7 rounded-md border border-input bg-transparent px-1 text-xs"
      >
        {NUMBER_FORMATS.map((f) => (
          <option key={f.id} value={f.id}>
            {f.label}
          </option>
        ))}
      </select>
      <FormatButton field="decimals-decrease" label="Decrease decimals" active={false} onPress={act(() => stepDecimals(editor, shapeId, -1))}>
        <MoveLeft className="h-3.5 w-3.5" />
      </FormatButton>
      <FormatButton field="decimals-increase" label="Increase decimals" active={false} onPress={act(() => stepDecimals(editor, shapeId, 1))}>
        <MoveRight className="h-3.5 w-3.5" />
      </FormatButton>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 gap-1 px-2 text-xs"
        aria-label="Conditional formatting"
        data-table-format="conditional"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onConditional}
      >
        Conditional formatting
        <ChevronDown className="h-2.5 w-2.5" />
      </Button>
      <LineDropdown
        label="Borders"
        format="borders"
        shapeId={shapeId}
        items={[
          { label: "All", run: act(() => setBorders(editor, shapeId, "all")), disabled: false },
          { label: "Outside", run: act(() => setBorders(editor, shapeId, "outside")), disabled: false },
          { label: "Thick outside", run: act(() => setBorders(editor, shapeId, "thick-outside")), disabled: false },
          { label: "None", run: act(() => setBorders(editor, shapeId, "none")), disabled: false },
        ]}
      />
    </Group>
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

function PresetDropdown({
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

export function TableTab({ editor }: { editor: Editor }) {
  const [conditionalOpen, setConditionalOpen] = useState(false);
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
  if (!shapeId || !sel) {
    return <div className="flex items-center text-muted-foreground">No table selected.</div>;
  }
  const rowCount = selectedIndices(sel.ranges, "row").length;
  const colCount = selectedIndices(sel.ranges, "col").length;

  const anchorStyle = styles?.[cellKey(sel.anchor.col, sel.anchor.row)];
  const anchorType = resolveCellType(
    anchorStyle,
    tableSettings.columnTypes,
    tableSettings.headerRow,
    sel.anchor.col,
    sel.anchor.row,
  );
  const summary =
    cells && sel.ranges.some((r) => r.c0 !== r.c1 || r.r0 !== r.r1 || sel.ranges.length > 1)
      ? summarizeSelection(sel.ranges, getCellDisplay(cells, cols, rows, tableSettings.tableId), merges)
      : null;
  const summaryText = summary && [
    ["sum", "Sum", formatCellValue(formatNumber(summary.sum), anchorStyle)],
    ["average", "Average", summary.average === null ? "" : formatCellValue(formatNumber(summary.average), anchorStyle)],
    ["count", "Count", String(summary.count)],
  ];

  const act = (run: () => void) => () => {
    run();
    focusTableGrid(shapeId);
  };

  return (
    <div className="flex items-stretch overflow-x-auto">
      <Group label="Formulas">
        <FormulaBar editor={editor} shapeId={shapeId} anchor={sel.anchor} />
      </Group>
      <GroupDivider />
      <FormatGroup
        editor={editor}
        shapeId={shapeId}
        style={styles?.[cellKey(sel.anchor.col, sel.anchor.row)] ?? {}}
        cellType={anchorType}
        canMerge={mergeTarget(merges, sel.range) !== null}
        canUnmerge={removeMergesIn(merges, sel.ranges).length !== merges.length}
        act={act}
        onConditional={() => setConditionalOpen(true)}
      />
      <ConditionalFormattingDialog
        editor={editor}
        shapeId={shapeId}
        open={conditionalOpen}
        onOpenChange={setConditionalOpen}
      />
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
          {CELL_TYPES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        {anchorType === "dropdown" && (
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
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
        <FormatButton
          field="filter"
          label="Filter"
          active={!!tableSettings.filterOn}
          onPress={act(() => setFilterOn(editor, shapeId, !tableSettings.filterOn))}
        >
          <Filter className="h-3.5 w-3.5" />
        </FormatButton>
        <FormatButton field="exportCsv" label="Export CSV" active={false} onPress={() => void exportCsvTable(editor, shapeId)}>
          <FileDown className="h-3.5 w-3.5" />
        </FormatButton>
      </Group>
      <GroupDivider />
      <Group label="Table">
        <TableNameInput editor={editor} shapeId={shapeId} name={tableSettings.name ?? ""} />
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
        <FormatButton
          field="headerRow"
          label="Header row"
          active={!!tableSettings.headerRow}
          onPress={act(() => setTableStyle(editor, shapeId, { headerRow: !tableSettings.headerRow }))}
        >
          <PanelTop className="h-3.5 w-3.5" />
        </FormatButton>
        <FormatButton
          field="striped"
          label="Striped rows"
          active={!!tableSettings.striped}
          onPress={act(() => setTableStyle(editor, shapeId, { striped: !tableSettings.striped }))}
        >
          <Rows3 className="h-3.5 w-3.5" />
        </FormatButton>
        <PresetDropdown
          shapeId={shapeId}
          preset={tableSettings.stylePreset}
          onPick={(id) => act(() => setTableStyle(editor, shapeId, { stylePreset: id }))()}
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
      {summaryText && (
        <div
          data-table-summary=""
          className="sticky right-0 ml-auto flex shrink-0 items-center gap-3 self-center bg-background pl-3 text-xs text-muted-foreground"
        >
          {summaryText.map(([id, label, value]) => (
            <span key={id}>
              {label}: <span data-table-summary-value={id} className="font-medium text-foreground">{value}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
