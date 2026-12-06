"use client";

import { useState } from "react";
import type { Editor } from "@tldraw/tldraw";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  Bold,
  Highlighter,
  Eraser,
  Italic,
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
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  applyStyle,
  clearSelection,
  mergeSelection,
  setBorders,
  setNumberFormat,
  setTableStyle,
  stepDecimals,
  toggleStyle,
  toggleWrap,
  unmergeSelection,
} from "@/lib/tables/actions";
import { NUMBER_FORMATS } from "@/lib/tables/format";
import { mergeTarget, removeMergesIn } from "@/lib/tables/merges";
import { DEFAULT_FONT_SIZE, FONT_SIZES } from "@/lib/tables/styles";
import { ConditionalFormattingDialog } from "./ConditionalFormattingDialog";
import {
  ColorDropdown,
  FormatButton,
  Group,
  GroupDivider,
  LineDropdown,
  PresetDropdown,
  Segmented,
  useTableRibbon,
} from "./tableRibbonParts";

const SEG = "h-[22px] w-[22px]";

export function TableFormatTab({ editor }: { editor: Editor }) {
  const [conditionalOpen, setConditionalOpen] = useState(false);
  const t = useTableRibbon(editor);
  if (!t) return <div className="flex items-center text-muted-foreground">No table selected.</div>;
  const { shapeId, sel, tableSettings, merges, anchorType, anchorStyle, act } = t;
  const style = anchorStyle ?? {};

  const align = (field: "hAlign" | "vAlign", value: "left" | "center" | "right" | "top" | "middle" | "bottom") =>
    act(() => applyStyle(editor, shapeId, { [field]: style[field] === value ? undefined : value }));
  const icon = "h-3.5 w-3.5";

  return (
    <div className="flex items-stretch overflow-x-auto">
      <Group label="Font">
        <FormatButton field="bold" label="Bold" active={!!style.bold} onPress={act(() => toggleStyle(editor, shapeId, "bold"))}>
          <Bold className={icon} />
        </FormatButton>
        <FormatButton field="italic" label="Italic" active={!!style.italic} onPress={act(() => toggleStyle(editor, shapeId, "italic"))}>
          <Italic className={icon} />
        </FormatButton>
        <FormatButton field="strike" label="Strikethrough" active={!!style.strike} onPress={act(() => toggleStyle(editor, shapeId, "strike"))}>
          <Strikethrough className={icon} />
        </FormatButton>
        <select
          aria-label="Font size"
          data-table-format="fontSize"
          value={style.fontSize ?? DEFAULT_FONT_SIZE}
          onChange={(e) => {
            const size = Number(e.target.value);
            act(() => applyStyle(editor, shapeId, { fontSize: size === DEFAULT_FONT_SIZE ? undefined : size }))();
          }}
          className="h-7 w-12 rounded-md border border-input bg-transparent px-1 text-xs"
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
          icon={<Type className={icon} />}
          onPick={(color) => act(() => applyStyle(editor, shapeId, { color }))()}
        />
        <ColorDropdown
          field="fill"
          label="Fill color"
          value={style.fill}
          icon={<PaintBucket className={icon} />}
          onPick={(fill) => act(() => applyStyle(editor, shapeId, { fill }))()}
        />
      </Group>
      <GroupDivider />
      <Group label="Alignment">
        <Segmented>
          <FormatButton className={SEG} field="hAlign-left" label="Align left" active={style.hAlign === "left"} onPress={align("hAlign", "left")}>
            <AlignLeft className={icon} />
          </FormatButton>
          <FormatButton className={SEG} field="hAlign-center" label="Align center" active={style.hAlign === "center"} onPress={align("hAlign", "center")}>
            <AlignCenter className={icon} />
          </FormatButton>
          <FormatButton className={SEG} field="hAlign-right" label="Align right" active={style.hAlign === "right"} onPress={align("hAlign", "right")}>
            <AlignRight className={icon} />
          </FormatButton>
        </Segmented>
        <Segmented>
          <FormatButton className={SEG} field="vAlign-top" label="Align top" active={style.vAlign === "top"} onPress={align("vAlign", "top")}>
            <AlignVerticalJustifyStart className={icon} />
          </FormatButton>
          <FormatButton className={SEG} field="vAlign-middle" label="Align middle" active={style.vAlign === "middle"} onPress={align("vAlign", "middle")}>
            <AlignVerticalJustifyCenter className={icon} />
          </FormatButton>
          <FormatButton className={SEG} field="vAlign-bottom" label="Align bottom" active={style.vAlign === "bottom"} onPress={align("vAlign", "bottom")}>
            <AlignVerticalJustifyEnd className={icon} />
          </FormatButton>
        </Segmented>
        <FormatButton field="wrap" label="Wrap text" active={!!style.wrap} onPress={act(() => toggleWrap(editor, shapeId))}>
          <WrapText className={icon} />
        </FormatButton>
        <FormatButton field="merge" label="Merge cells" active={false} disabled={mergeTarget(merges, sel.range) === null} onPress={act(() => mergeSelection(editor, shapeId))}>
          <TableCellsMerge className={icon} />
        </FormatButton>
        <FormatButton field="unmerge" label="Unmerge cells" active={false} disabled={removeMergesIn(merges, sel.ranges).length === merges.length} onPress={act(() => unmergeSelection(editor, shapeId))}>
          <TableCellsSplit className={icon} />
        </FormatButton>
      </Group>
      <GroupDivider />
      <Group label="Number">
        <select
          aria-label="Number format"
          data-table-format="numFmt"
          value={style.numFmt ?? (anchorType === "date" ? "date-long" : "general")}
          onChange={(e) => act(() => setNumberFormat(editor, shapeId, e.target.value))()}
          className="h-7 w-24 rounded-md border border-input bg-transparent px-1 text-xs"
        >
          {NUMBER_FORMATS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
        <FormatButton field="decimals-decrease" label="Decrease decimals" active={false} onPress={act(() => stepDecimals(editor, shapeId, -1))}>
          <MoveLeft className={icon} />
        </FormatButton>
        <FormatButton field="decimals-increase" label="Increase decimals" active={false} onPress={act(() => stepDecimals(editor, shapeId, 1))}>
          <MoveRight className={icon} />
        </FormatButton>
      </Group>
      <GroupDivider />
      <Group label="Borders & rules">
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
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-7 px-0"
          aria-label="Conditional formatting"
          title="Conditional formatting"
          data-table-format="conditional"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setConditionalOpen(true)}
        >
          <Highlighter className="h-3.5 w-3.5" />
        </Button>
        <ConditionalFormattingDialog
          editor={editor}
          shapeId={shapeId}
          open={conditionalOpen}
          onOpenChange={setConditionalOpen}
        />
      </Group>
      <GroupDivider />
      <Group label="Style">
        <PresetDropdown
          shapeId={shapeId}
          preset={tableSettings.stylePreset}
          onPick={(id) => act(() => setTableStyle(editor, shapeId, { stylePreset: id }))()}
        />
        <FormatButton
          field="headerRow"
          label="Header row"
          active={!!tableSettings.headerRow}
          onPress={act(() => setTableStyle(editor, shapeId, { headerRow: !tableSettings.headerRow }))}
        >
          <PanelTop className={icon} />
        </FormatButton>
        <FormatButton
          field="striped"
          label="Striped rows"
          active={!!tableSettings.striped}
          onPress={act(() => setTableStyle(editor, shapeId, { striped: !tableSettings.striped }))}
        >
          <Rows3 className={icon} />
        </FormatButton>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-6"
                aria-label="Clear"
                onMouseDown={(e) => e.preventDefault()}
                onClick={act(() => clearSelection(editor, shapeId))}
              >
                <Eraser className={icon} />
              </Button>
            }
          />
          <TooltipContent>Clear cells</TooltipContent>
        </Tooltip>
      </Group>
    </div>
  );
}
