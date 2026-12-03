"use client";

// A spreadsheet-style tldraw box shape. Cells hold the typed text (a leading "="
// marks a formula) keyed by address such as "A1". The grid is pointer-events:
// none until the shape is being edited, so tldraw selects and drags the whole
// shape; while editing, cells take pointer and key events instead.

import {
  BaseBoxShapeUtil,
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
import { TableShapeComponent } from "./table/TableShapeComponent";

export { cellKey, columnLabel, TABLE_GUTTER_WIDTH, TABLE_HEADER_HEIGHT };

export type TableShapeProps = {
  // Total size including the gutters.
  w: number;
  h: number;
  colWidths: number[];
  rowHeights: number[];
  cells: Record<string, string>;
};

declare module "@tldraw/tlschema" {
  interface TLGlobalShapePropsMap {
    table: TableShapeProps;
  }
}

export type TableShape = TLBaseShape<"table", TableShapeProps>;

export const tableShapeMigrations = createShapePropsMigrationSequence({ sequence: [] });

export class TableShapeUtil extends BaseBoxShapeUtil<TableShape> {
  static override type = "table" as const;

  static override props: RecordProps<TableShape> = {
    w: T.number,
    h: T.number,
    colWidths: T.arrayOf(T.number),
    rowHeights: T.arrayOf(T.number),
    cells: T.dict(T.string, T.string),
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
    };
  }

  component(shape: TableShape) {
    return <TableShapeComponent shape={shape} />;
  }

  indicator(shape: TableShape) {
    return <rect width={shape.props.w} height={shape.props.h} />;
  }
}
