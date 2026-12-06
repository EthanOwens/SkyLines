"use client";

// A spreadsheet-style tldraw box shape. Cells hold the typed text (a leading "="
// marks a formula) keyed by address such as "A1". The grid is pointer-events:
// none until the shape is being edited, so tldraw selects and drags the whole
// shape; while editing, cells take pointer and key events instead.

import {
  BaseBoxShapeUtil,
  createShapePropsMigrationIds,
  createShapePropsMigrationSequence,
  T,
  type RecordProps,
  type TLBaseShape,
} from "@tldraw/tldraw";
import { cellKey, columnLabel } from "@/lib/tables/formula";
import {
  DEFAULT_COLUMNS,
  DEFAULT_COL_WIDTH,
  DEFAULT_ROWS,
  DEFAULT_ROW_HEIGHT,
  TABLE_GUTTER_WIDTH,
  TABLE_HEADER_HEIGHT,
  sum,
} from "@/lib/tables/grid";
import { isCellColor, type CellStyle, type TableSettings } from "@/lib/tables/styles";
import { TableShapeComponent } from "./table/TableShapeComponent";

export { cellKey, columnLabel, TABLE_GUTTER_WIDTH, TABLE_HEADER_HEIGHT };

export type TableShapeProps = {
  // Total size including the gutters.
  w: number;
  h: number;
  colWidths: number[];
  rowHeights: number[];
  cells: Record<string, string>;
  // Sparse: only cells with a non-default field, keyed like `cells`.
  styles: Record<string, CellStyle>;
  settings: TableSettings;
};

declare module "@tldraw/tlschema" {
  interface TLGlobalShapePropsMap {
    table: TableShapeProps;
  }
}

export type TableShape = TLBaseShape<"table", TableShapeProps>;

const Versions = createShapePropsMigrationIds("table", { AddStylesAndSettings: 1 });

export const tableShapeMigrations = createShapePropsMigrationSequence({
  sequence: [
    {
      id: Versions.AddStylesAndSettings,
      up: (props) => {
        props.styles = {};
        props.settings = {};
      },
      down: (props) => {
        delete props.styles;
        delete props.settings;
      },
    },
  ],
});

const colorValidator = T.string.check((value) => {
  if (!isCellColor(value)) throw new Error("expected a palette slot or #rrggbb");
});
const borderSide = T.literalEnum("thin", "thick", "none").optional();
const cellType = T.literalEnum("text", "checkbox", "dropdown", "date");
const cellStyleValidator = T.object({
  bold: T.boolean.optional(),
  italic: T.boolean.optional(),
  strike: T.boolean.optional(),
  color: colorValidator.optional(),
  fill: colorValidator.optional(),
  fontSize: T.positiveNumber.optional(),
  hAlign: T.literalEnum("left", "center", "right").optional(),
  vAlign: T.literalEnum("top", "middle", "bottom").optional(),
  wrap: T.boolean.optional(),
  numFmt: T.string.optional(),
  decimals: T.positiveInteger.optional(),
  border: T.object({ top: borderSide, right: borderSide, bottom: borderSide, left: borderSide }).optional(),
  type: cellType.optional(),
  listId: T.string.optional(),
  link: T.string.optional(),
  comment: T.string.optional(),
});
const settingsValidator = T.object({
  name: T.string.optional(),
  tableId: T.string.optional(),
  headerRow: T.boolean.optional(),
  striped: T.boolean.optional(),
  stylePreset: T.string.optional(),
  lists: T.arrayOf(
    T.object({
      id: T.string,
      name: T.string,
      options: T.arrayOf(T.object({ value: T.string, color: colorValidator.optional() })),
    }),
  ).optional(),
  columnTypes: T.dict(T.string, T.object({ type: cellType, listId: T.string.optional() })).optional(),
  hiddenRows: T.arrayOf(T.number).optional(),
  hiddenCols: T.arrayOf(T.number).optional(),
  filterOn: T.boolean.optional(),
  filters: T.dict(T.string, T.object({ values: T.arrayOf(T.string).optional(), contains: T.string.optional() })).optional(),
  filteredRows: T.arrayOf(T.number).optional(),
  conditional: T.arrayOf(T.jsonValue).optional(),
  merges: T.arrayOf(T.object({ c0: T.number, r0: T.number, c1: T.number, r1: T.number })).optional(),
});

export class TableShapeUtil extends BaseBoxShapeUtil<TableShape> {
  static override type = "table" as const;

  static override props: RecordProps<TableShape> = {
    w: T.number,
    h: T.number,
    colWidths: T.arrayOf(T.number),
    rowHeights: T.arrayOf(T.number),
    cells: T.dict(T.string, T.string),
    styles: T.dict(T.string, cellStyleValidator),
    settings: settingsValidator,
  };

  static override migrations = tableShapeMigrations;

  override canEdit() {
    return true;
  }

  // Culled shapes get display:none, which drops them mid-drag in WebView2.
  override canCull() {
    return false;
  }

  override getDefaultProps(): TableShape["props"] {
    const colWidths = Array<number>(DEFAULT_COLUMNS).fill(DEFAULT_COL_WIDTH);
    const rowHeights = Array<number>(DEFAULT_ROWS).fill(DEFAULT_ROW_HEIGHT);
    return {
      w: TABLE_GUTTER_WIDTH + sum(colWidths),
      h: TABLE_HEADER_HEIGHT + sum(rowHeights),
      colWidths,
      rowHeights,
      cells: {},
      styles: {},
      settings: {},
    };
  }

  component(shape: TableShape) {
    return <TableShapeComponent shape={shape} />;
  }

  indicator(shape: TableShape) {
    return <rect width={shape.props.w} height={shape.props.h} />;
  }
}
