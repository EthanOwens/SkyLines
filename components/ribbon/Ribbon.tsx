"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useEditorState } from "@tiptap/react";
import {
  DefaultColorStyle,
  DefaultDashStyle,
  DefaultFillStyle,
  DefaultSizeStyle,
  GeoShapeGeoStyle,
  createShapeId,
  react,
  useValue,
  type Editor,
  type StyleProp,
  type TLDefaultColorStyle,
  type TLDefaultDashStyle,
  type TLDefaultFillStyle,
  type TLDefaultSizeStyle,
} from "@tldraw/tldraw";
import { resumeEditingWithRichTextTool, switchToToolExplicitly } from "@/components/canvas/RichTextTool";
import { importCsvTable } from "@/lib/tables/actions";
import { CellLinkDialog } from "@/components/canvas/table/CellLinkDialog";
import { DropdownListDialog } from "./DropdownListDialog";
import { TableMergeConfirm } from "./TableMergeConfirm";
import { TableFormatTab } from "./TableFormatTab";
import { TableTab } from "./TableTab";
import { StickyNotesHome } from "@/components/sticky/StickyNotesHome";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/stores/appStore";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  FileUp,
  Image as ImageIcon,
  Link as LinkIcon,
  MousePointer2,
  Pencil,
  Table as TableIcon,
  Eraser,
  Square,
  Circle,
  ArrowUpRight,
  ChevronDown,
} from "lucide-react";
import {
  FONT_FAMILIES,
  FONT_SIZES,
  TEXT_COLORS,
  applyFontFamily,
  applyFontSize,
  applyTextColor,
  formatActions,
  selectFormatActionState,
  type FormatActionState,
} from "./formatActions";

// The Draw tab only appears on /canvas.

type RibbonTab = "insert" | "format" | "draw" | "table" | "cell-format";

// Same trailing-slash normalization as AppShell (trailingSlash: true).
function normalizePathname(pathname: string | null): string | null {
  if (!pathname) return pathname;
  return pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
}

function FormatBtn({
  onClick,
  active,
  tip,
  children,
  disabled,
  className,
}: {
  onClick: () => void;
  active?: boolean;
  tip: string;
  children: React.ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={active ? "secondary" : "ghost"}
            size="icon"
            className={cn("h-7 w-7", className)}
            onClick={onClick}
            disabled={disabled}
          >
            {children}
          </Button>
        }
      />
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  );
}

// Format controls act on the store's activeEditor (the Ribbon is a sibling of
// the editor). With no active editor they stay visible but neutral.
const NEUTRAL_FORMAT_STATE: FormatActionState = {
  bold: false,
  italic: false,
  strike: false,
  code: false,
  heading1: false,
  heading2: false,
  heading3: false,
  bulletList: false,
  orderedList: false,
  taskList: false,
  blockquote: false,
  link: null,
  canUndo: false,
  canRedo: false,
  fontFamily: "",
  fontSize: "",
  color: "",
  highlight: null,
};

function InsertTab() {
  const activeEditor = useAppStore((s) => s.activeEditor);
  const activeCanvasEditor = useAppStore((s) => s.activeCanvasEditor);
  const requestLinkDialog = useAppStore((s) => s.requestLinkDialog);
  const activeTable = useAppStore((s) => s.activeTable);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  const liveState = useEditorState({
    editor: activeEditor,
    selector: ({ editor }) => (editor && !editor.isDestroyed ? selectFormatActionState(editor) : null),
  });

  const state = activeEditor && liveState ? liveState : NEUTRAL_FORMAT_STATE;
  const disabledAll = !activeEditor || !liveState;

  function insertImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !activeEditor) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        activeEditor.chain().focus().setImage({ src: reader.result }).run();
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  }

  async function importCsv(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !activeCanvasEditor) return;
    importCsvTable(activeCanvasEditor, await file.text());
  }

  function setLink() {
    if (activeTable) useAppStore.getState().setCellLinkRequest({ shapeId: activeTable.shapeId, mode: "link" });
    else if (activeEditor) requestLinkDialog();
  }

  function insertTable() {
    if (!activeCanvasEditor) return;
    const id = createShapeId();
    const { w, h } = activeCanvasEditor.getShapeUtil("table").getDefaultProps();
    const center = activeCanvasEditor.getViewportPageBounds().center;
    activeCanvasEditor.markHistoryStoppingPoint("insert table");
    activeCanvasEditor.createShape({ id, type: "table", x: center.x - w / 2, y: center.y - h / 2 });
    resumeEditingWithRichTextTool(activeCanvasEditor, id);
  }

  return (
    <div className="flex items-center gap-0.5 overflow-x-auto">
      <FormatBtn
        tip={activeCanvasEditor ? "Table" : "Open a canvas page"}
        disabled={!activeCanvasEditor}
        onClick={insertTable}
      >
        <TableIcon className="h-3.5 w-3.5" />
      </FormatBtn>
      <FormatBtn
        tip={activeCanvasEditor ? "Import CSV" : "Open a canvas page"}
        disabled={!activeCanvasEditor}
        onClick={() => csvInputRef.current?.click()}
      >
        <FileUp className="h-3.5 w-3.5" />
      </FormatBtn>
      <input
        ref={csvInputRef}
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/plain"
        className="hidden"
        data-csv-import=""
        onChange={importCsv}
      />

      <Separator orientation="vertical" className="mx-1 h-5" />

      <FormatBtn
        tip="Insert image"
        disabled={disabledAll}
        onClick={() => fileInputRef.current?.click()}
      >
        <ImageIcon className="h-3.5 w-3.5" />
      </FormatBtn>
      <FormatBtn tip="Insert link" active={!activeTable && state.link !== null} disabled={disabledAll && !activeTable} onClick={setLink}>
        <LinkIcon className="h-3.5 w-3.5" />
      </FormatBtn>
      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={insertImage} />
    </div>
  );
}

function FormatTab() {
  const activeEditor = useAppStore((s) => s.activeEditor);

  // The editor's identity doesn't change with its state, so subscribe with
  // useEditorState.
  const liveState = useEditorState({
    editor: activeEditor,
    selector: ({ editor }) => (editor && !editor.isDestroyed ? selectFormatActionState(editor) : null),
  });

  const state = activeEditor && liveState ? liveState : NEUTRAL_FORMAT_STATE;
  const disabledAll = !activeEditor || !liveState;

  return (
    <div className="flex items-center gap-0.5 overflow-x-auto">
      {formatActions.map((action) => (
        <FormatBtn
          key={action.id}
          tip={action.tip}
          active={action.isActive(state)}
          disabled={disabledAll || action.isDisabled?.(state)}
          onClick={() => activeEditor && action.run(activeEditor)}
        >
          <action.icon className="h-3.5 w-3.5" />
        </FormatBtn>
      ))}

      <Separator orientation="vertical" className="mx-1 h-5" />

      <select
        aria-label="Font family"
        className="h-7 rounded-md border border-border bg-background px-1.5 text-xs text-foreground disabled:cursor-not-allowed disabled:opacity-50"
        value={state.fontFamily}
        disabled={disabledAll}
        onChange={(e) => activeEditor && applyFontFamily(activeEditor, e.target.value)}
      >
        {FONT_FAMILIES.map((f) => (
          <option key={f.value} value={f.value}>
            {f.label}
          </option>
        ))}
      </select>

      <select
        aria-label="Font size"
        className="h-7 rounded-md border border-border bg-background px-1.5 text-xs text-foreground disabled:cursor-not-allowed disabled:opacity-50"
        value={state.fontSize}
        disabled={disabledAll}
        onChange={(e) => activeEditor && applyFontSize(activeEditor, e.target.value)}
      >
        {FONT_SIZES.map((f) => (
          <option key={f.value} value={f.value}>
            {f.label}
          </option>
        ))}
      </select>

      <Separator orientation="vertical" className="mx-1 h-5" />

      <div className="flex items-center gap-1">
        {TEXT_COLORS.map((c) => (
          <Tooltip key={c.value || "default"}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  disabled={disabledAll}
                  onClick={() => activeEditor && applyTextColor(activeEditor, c.value)}
                  className={cn(
                    "h-5 w-5 rounded-full border disabled:cursor-not-allowed disabled:opacity-50",
                    state.color === c.value ? "ring-2 ring-ring ring-offset-1" : "border-border",
                  )}
                  style={{ backgroundColor: c.value || "transparent" }}
                />
              }
            />
            <TooltipContent>{c.label}</TooltipContent>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}

// The Draw tab is the only tool switcher, since CanvasEditor hides tldraw's
// toolbar. Values mirror tldraw's STYLES; swatches use each color's light-mode
// hex.
const DRAW_COLORS: { label: string; value: TLDefaultColorStyle; hex: string }[] = [
  { label: "Black", value: "black", hex: "#1d1d1d" },
  { label: "Grey", value: "grey", hex: "#9fa8b2" },
  { label: "Light violet", value: "light-violet", hex: "#e085f4" },
  { label: "Violet", value: "violet", hex: "#ae3ec9" },
  { label: "Blue", value: "blue", hex: "#4465e9" },
  { label: "Light blue", value: "light-blue", hex: "#4ba1f1" },
  { label: "Yellow", value: "yellow", hex: "#f1ac4b" },
  { label: "Orange", value: "orange", hex: "#e16919" },
  { label: "Green", value: "green", hex: "#099268" },
  { label: "Light green", value: "light-green", hex: "#4cb05e" },
  { label: "Light red", value: "light-red", hex: "#f87777" },
  { label: "Red", value: "red", hex: "#e03131" },
];

const DRAW_FILLS: { label: string; value: TLDefaultFillStyle }[] = [
  { label: "None", value: "none" },
  { label: "Semi", value: "semi" },
  { label: "Solid", value: "solid" },
];

const DRAW_DASHES: { label: string; value: TLDefaultDashStyle }[] = [
  { label: "Draw", value: "draw" },
  { label: "Dashed", value: "dashed" },
  { label: "Dotted", value: "dotted" },
  { label: "Solid", value: "solid" },
];

const DRAW_SIZES: { label: string; value: TLDefaultSizeStyle }[] = [
  { label: "Small", value: "s" },
  { label: "Medium", value: "m" },
  { label: "Large", value: "l" },
  { label: "Extra large", value: "xl" },
];

// Drawn in CSS: lucide has no icons for tldraw's fill and dash styles.
function FillIcon({ variant }: { variant: TLDefaultFillStyle }) {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
      <rect
        x="2.5"
        y="2.5"
        width="11"
        height="11"
        rx="2"
        fill={variant === "none" ? "none" : "currentColor"}
        fillOpacity={variant === "solid" ? 1 : variant === "semi" ? 0.35 : 0}
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}

function DashIcon({ variant }: { variant: TLDefaultDashStyle }) {
  const dashArray =
    variant === "dashed" ? "3 2" : variant === "dotted" ? "0.1 2.2" : undefined;
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden="true">
      <path
        d={variant === "draw" ? "M2 10.5c1.5-5 3-6.5 4-2s2 5.5 3 1 2.5-5.5 4-1.5" : "M2 8h12"}
        fill="none"
        stroke="currentColor"
        strokeWidth={variant === "dotted" ? 2.25 : 1.5}
        strokeLinecap={variant === "dotted" || variant === "draw" ? "round" : "butt"}
        strokeDasharray={dashArray}
      />
    </svg>
  );
}

function DrawTab() {
  const activeCanvasEditor = useAppStore((s) => s.activeCanvasEditor);

  // The current tool is a tldraw signal, so it needs useValue to see changes
  // made outside this tab.
  const liveToolId = useValue(
    "ribbon draw tab: current tool id",
    () => activeCanvasEditor?.getCurrentToolId() ?? null,
    [activeCanvasEditor],
  );
  const geoStyle = useValue(
    "ribbon draw tab: current geo style",
    () => activeCanvasEditor?.getSharedStyles().getAsKnownValue(GeoShapeGeoStyle) ?? null,
    [activeCanvasEditor],
  );

  // getAsKnownValue returns null for mixed selections, which means no
  // highlight.
  const colorStyle = useValue(
    "ribbon draw tab: current color style",
    () => activeCanvasEditor?.getSharedStyles().getAsKnownValue(DefaultColorStyle) ?? null,
    [activeCanvasEditor],
  );
  const fillStyle = useValue(
    "ribbon draw tab: current fill style",
    () => activeCanvasEditor?.getSharedStyles().getAsKnownValue(DefaultFillStyle) ?? null,
    [activeCanvasEditor],
  );
  const dashStyle = useValue(
    "ribbon draw tab: current dash style",
    () => activeCanvasEditor?.getSharedStyles().getAsKnownValue(DefaultDashStyle) ?? null,
    [activeCanvasEditor],
  );
  const sizeStyle = useValue(
    "ribbon draw tab: current size style",
    () => activeCanvasEditor?.getSharedStyles().getAsKnownValue(DefaultSizeStyle) ?? null,
    [activeCanvasEditor],
  );

  if (!activeCanvasEditor) {
    return <div className="flex items-center text-muted-foreground">No canvas available.</div>;
  }

  // Deliberate switches go through switchToToolExplicitly; see
  // RichTextTool.tsx.
  function setTool(id: string) {
    if (!activeCanvasEditor) return;
    switchToToolExplicitly(activeCanvasEditor, id);
  }

  function setGeoTool(geo: "rectangle" | "ellipse") {
    if (!activeCanvasEditor) return;
    activeCanvasEditor.run(() => {
      activeCanvasEditor.setStyleForNextShapes(GeoShapeGeoStyle, geo);
      switchToToolExplicitly(activeCanvasEditor, "geo");
    });
  }

  const isGeo = (geo: "rectangle" | "ellipse") => liveToolId === "geo" && geoStyle === geo;

  // Restyle the selected shapes and the next-shape style, like tldraw's own
  // style panel.
  function setStyle<T>(style: StyleProp<T>, value: T) {
    if (!activeCanvasEditor) return;
    activeCanvasEditor.run(() => {
      if (activeCanvasEditor.isIn("select")) {
        activeCanvasEditor.setStyleForSelectedShapes(style, value);
      }
      activeCanvasEditor.setStyleForNextShapes(style, value);
      activeCanvasEditor.updateInstanceState({ isChangingStyle: true });
    });
  }

  return (
    <div className="flex items-center gap-0.5 overflow-x-auto">
      <FormatBtn tip="Select" active={liveToolId === "rich-text"} onClick={() => setTool("rich-text")}>
        <MousePointer2 className="h-3.5 w-3.5" />
      </FormatBtn>
      <div className="flex items-center">
        <FormatBtn tip="Pencil" active={liveToolId === "draw"} onClick={() => setTool("draw")}>
          <Pencil className="h-3.5 w-3.5" />
        </FormatBtn>
        <Tooltip>
          <DropdownMenu>
            <TooltipTrigger
              render={
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-5 shrink-0 px-0"
                      aria-label="Pencil color"
                    >
                      <ChevronDown className="h-2.5 w-2.5" />
                    </Button>
                  }
                />
              }
            />
            <DropdownMenuContent align="start" className="w-auto min-w-0 p-1.5">
              <div className="grid grid-cols-4 gap-1">
                {DRAW_COLORS.map((c) => (
                  <Tooltip key={c.value}>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          onClick={() => setStyle(DefaultColorStyle, c.value)}
                          className={cn(
                            "h-5 w-5 rounded-full border border-border",
                            colorStyle === c.value && "ring-2 ring-ring ring-offset-1",
                          )}
                          style={{ backgroundColor: c.hex }}
                        />
                      }
                    />
                    <TooltipContent>{c.label}</TooltipContent>
                  </Tooltip>
                ))}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
          <TooltipContent>Pencil color</TooltipContent>
        </Tooltip>
      </div>
      <FormatBtn tip="Eraser" active={liveToolId === "eraser"} onClick={() => setTool("eraser")}>
        <Eraser className="h-3.5 w-3.5" />
      </FormatBtn>

      <Separator orientation="vertical" className="mx-1 h-5" />

      <FormatBtn tip="Rectangle" active={isGeo("rectangle")} onClick={() => setGeoTool("rectangle")}>
        <Square className="h-3.5 w-3.5" />
      </FormatBtn>
      <FormatBtn tip="Ellipse" active={isGeo("ellipse")} onClick={() => setGeoTool("ellipse")}>
        <Circle className="h-3.5 w-3.5" />
      </FormatBtn>
      <FormatBtn tip="Arrow" active={liveToolId === "arrow"} onClick={() => setTool("arrow")}>
        <ArrowUpRight className="h-3.5 w-3.5" />
      </FormatBtn>

      <Separator orientation="vertical" className="mx-1 h-5" />

      <div className="flex items-center gap-1">
        {DRAW_COLORS.map((c) => (
          <Tooltip key={c.value}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  onClick={() => setStyle(DefaultColorStyle, c.value)}
                  className={cn(
                    "h-5 w-5 rounded-full border border-border",
                    colorStyle === c.value && "ring-2 ring-ring ring-offset-1",
                  )}
                  style={{ backgroundColor: c.hex }}
                />
              }
            />
            <TooltipContent>{c.label}</TooltipContent>
          </Tooltip>
        ))}
      </div>

      <Separator orientation="vertical" className="mx-1 h-5" />

      {DRAW_FILLS.map((f) => (
        <FormatBtn
          key={f.value}
          tip={`Fill: ${f.label}`}
          active={fillStyle === f.value}
          onClick={() => setStyle(DefaultFillStyle, f.value)}
        >
          <FillIcon variant={f.value} />
        </FormatBtn>
      ))}

      <Separator orientation="vertical" className="mx-1 h-5" />

      {DRAW_DASHES.map((d) => (
        <FormatBtn
          key={d.value}
          tip={`Stroke: ${d.label}`}
          active={dashStyle === d.value}
          onClick={() => setStyle(DefaultDashStyle, d.value)}
        >
          <DashIcon variant={d.value} />
        </FormatBtn>
      ))}

      <Separator orientation="vertical" className="mx-1 h-5" />

      {DRAW_SIZES.map((s) => (
        <FormatBtn
          key={s.value}
          tip={`Size: ${s.label}`}
          active={sizeStyle === s.value}
          onClick={() => setStyle(DefaultSizeStyle, s.value)}
          className="w-8 text-xs font-medium"
        >
          {s.value.toUpperCase()}
        </FormatBtn>
      ))}
    </div>
  );
}

export function Ribbon() {
  const pathname = usePathname();
  const activeCanvasEditor = useAppStore((s) => s.activeCanvasEditor);
  const normalizedPathname = normalizePathname(pathname);
  const isCanvasRoute = normalizedPathname === "/canvas";

  const [activeTab, setActiveTab] = useState<RibbonTab>("insert");
  const [stickyHomeOpen, setStickyHomeOpen] = useState(false);

  const tableEditing = useValue(
    "ribbon: a table is being edited",
    () => {
      const id = activeCanvasEditor?.getEditingShapeId();
      return !!id && activeCanvasEditor?.getShape(id)?.type === "table";
    },
    [activeCanvasEditor],
  );
  // Editing starting selects the Table tab; activeTab keeps the previous tab, which shows
  // again once editing ends. Adjusted during render so the tab never flashes the wrong body.
  const [seenTableEditing, setSeenTableEditing] = useState(false);
  const [tableTabOpen, setTableTabOpen] = useState(false);
  if (tableEditing !== seenTableEditing) {
    setSeenTableEditing(tableEditing);
    setTableTabOpen(tableEditing);
  }
  // Which of the two table tabs shows when editing starts: the one last used.
  const [tableTabId, setTableTabId] = useState<"table" | "cell-format">("table");
  const showTableTab = tableEditing && tableTabOpen;

  // Fall back to Insert if the Draw tab is open when leaving /canvas.
  const userTab = activeTab === "draw" && !isCanvasRoute ? "insert" : activeTab;
  const effectiveTab: RibbonTab = showTableTab ? tableTabId : userTab;

  const tabs: { id: RibbonTab; label: string }[] = [
    { id: "insert", label: "Insert" },
    { id: "format", label: "Format" },
    ...(isCanvasRoute ? ([{ id: "draw", label: "Draw" }] as const) : []),
    ...(tableEditing
      ? ([
          { id: "table", label: "Table" },
          { id: "cell-format", label: "Cell format" },
        ] as const)
      : []),
  ];

  function selectTab(id: RibbonTab) {
    if (id === "table" || id === "cell-format") {
      setTableTabId(id);
      setTableTabOpen(true);
      return;
    }
    setTableTabOpen(false);
    setActiveTab(id);
  }

  // Leaving the Draw tab returns the canvas to the rich-text tool, deferred
  // while a drag is in flight or something is selected (switching then would
  // break resize, rotate and Delete).
  useEffect(() => {
    // Table editing keeps the tool as it is; switching tools would end the edit.
    if (userTab === "draw" || !activeCanvasEditor) return;

    const shouldDeferReturnToRichText = (editor: Editor) =>
      editor.inputs.getIsPointing() ||
      editor.inputs.getIsDragging() ||
      editor.isInAny(
        "select.translating",
        "select.brushing",
        "select.resizing",
        "select.rotating",
      ) ||
      (editor.isIn("select") && editor.getSelectedShapeIds().length > 0);

    if (!shouldDeferReturnToRichText(activeCanvasEditor)) {
      switchToToolExplicitly(activeCanvasEditor, "rich-text");
      return;
    }

    const stop = react("ribbon: deferred return to rich-text after in-flight gesture", () => {
      if (shouldDeferReturnToRichText(activeCanvasEditor)) return;
      stop();
      activeCanvasEditor.disposables.delete(stop);
      switchToToolExplicitly(activeCanvasEditor, "rich-text");
    });
    activeCanvasEditor.disposables.add(stop);

    return () => {
      stop();
      activeCanvasEditor.disposables.delete(stop);
    };
  }, [userTab, activeCanvasEditor]);

  return (
    <div className="flex h-24 flex-col border-b border-border bg-background">
      <StickyNotesHome open={stickyHomeOpen} onOpenChange={setStickyHomeOpen} />
      <TableMergeConfirm />
      <DropdownListDialog />
      <CellLinkDialog />
      <div className="flex h-9 items-center gap-1 border-b border-border px-2">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            data-ribbon-tab={tab.id}
            onClick={() => selectTab(tab.id)}
            className={cn(
              "rounded-t-md px-3 py-1 text-sm transition-colors",
              effectiveTab === tab.id
                ? "bg-muted text-foreground font-medium"
                : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
            )}
          >
            {tab.label}
          </button>
        ))}
        {/* Opens the sticky notes dialog instead of a ribbon panel. */}
        <button
          type="button"
          onClick={() => setStickyHomeOpen(true)}
          className="ml-auto rounded-t-md px-3 py-1 text-sm text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
        >
          Sticky notes
        </button>
      </div>
      <div className="flex-1 px-3 py-2 text-sm text-muted-foreground">
        {effectiveTab === "insert" && <InsertTab />}
        {effectiveTab === "format" && <FormatTab />}
        {effectiveTab === "draw" && <DrawTab />}
        {effectiveTab === "table" && activeCanvasEditor && <TableTab editor={activeCanvasEditor} />}
        {effectiveTab === "cell-format" && activeCanvasEditor && <TableFormatTab editor={activeCanvasEditor} />}
      </div>
    </div>
  );
}
