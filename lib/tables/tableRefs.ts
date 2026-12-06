// Pure helpers for references between tables: converting formula text between the names the
// user sees and the ids that are stored, and picking table names. Imported by bare Node in
// scripts/, so: relative imports with a .ts extension, no "@/" aliases, erasable TypeScript only.

import { mapTablePrefixes, tableIdsIn, type CellMap, type TableEnv } from "./formula.ts";

// The environment cross-table references resolve against, set by the table index.
let linked: { env: TableEnv; version: () => number } | null = null;

export function linkTableEnv(env: TableEnv, version: () => number) {
  linked = { env, version };
}

export const linkedEnv = () => linked?.env;

// Changes whenever any indexed table changes, so cached displays of linking tables can be dropped.
export const linkedVersion = () => linked?.version() ?? 0;

export const storedTablePrefix = (id: string) => `[[tbl:${id}]]!`;

export function serializeTableName(name: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

// Formula text as the user reads and edits it: names instead of ids. A deleted table becomes
// #REF!; while the index is still loading the id form is kept.
export function toDisplayFormula(text: string, env: TableEnv | undefined = linked?.env): string {
  if (!env) return text;
  return mapTablePrefixes(text, (table, raw) => {
    if (!("id" in table)) return raw;
    const name = env.nameOf(table.id);
    if (name === undefined) return raw;
    return name === null ? null : `${serializeTableName(name)}!`;
  });
}

// The inverse, run when a cell is committed. Names that match no table stay as typed and show #NAME?.
export function toStoredFormula(text: string, env: TableEnv | undefined = linked?.env): string {
  if (!env) return text;
  return mapTablePrefixes(text, (table, raw) => {
    if (!("name" in table)) return raw;
    const hit = env.byName(table.name);
    return hit ? storedTablePrefix(hit.id) : raw;
  });
}

export const sameTableName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function isNameTaken(taken: Iterable<string>, name: string): boolean {
  for (const t of taken) if (sameTableName(t, name)) return true;
  return false;
}

// The lowest free TableN.
export function defaultTableName(taken: Iterable<string>): string {
  const names = [...taken];
  for (let n = 1; ; n++) {
    const candidate = `Table${n}`;
    if (!isNameTaken(names, candidate)) return candidate;
  }
}

// Ids of the tables a table's formulas refer to.
export function referencedTableIds(cells: CellMap): string[] {
  const ids = new Set<string>();
  for (const text of Object.values(cells)) for (const id of tableIdsIn(text)) ids.add(id);
  return [...ids];
}

// The id of a table saved without one. Derived from where it lives, so every reopen and every
// device agrees on it before anything has been written.
export function legacyTableId(pageId: string, shapeId: string): string {
  return `p-${pageId}-${shapeId.replace(/^shape:/, "")}`.replace(/[^A-Za-z0-9_-]/g, "_");
}

// Points formulas that refer to a table in `ids` at its replacement. Returns `cells` itself when nothing changed.
export function retargetTableRefs(cells: CellMap, ids: ReadonlyMap<string, string>): CellMap {
  let next: CellMap | null = null;
  for (const [key, value] of Object.entries(cells)) {
    if (!value.startsWith("=") || !value.includes("[[tbl:")) continue;
    const mapped = mapTablePrefixes(value, (table, raw) => {
      const to = "id" in table ? ids.get(table.id) : undefined;
      return to ? storedTablePrefix(to) : raw;
    });
    if (mapped !== value) (next ??= { ...cells })[key] = mapped;
  }
  return next ?? cells;
}

type SnapshotLike = { document?: { store?: Record<string, { typeName?: string; type?: string; props?: { cells?: CellMap; settings?: { tableId?: string; name?: string } } }> } };

// A copy of a page's snapshot whose tables have new ids and unique names, with formulas between
// the copied tables following the new ids. Used when a page is duplicated.
export function freshenTableIdentities(canvasData: object, takenNames: Iterable<string>, newId: () => string): object {
  const copy = structuredClone(canvasData) as SnapshotLike;
  const tables = Object.values(copy.document?.store ?? {}).filter((r) => r.typeName === "shape" && r.type === "table");
  const taken = [...takenNames];
  const ids = new Map<string, string>();
  for (const record of tables) {
    const settings = record.props?.settings;
    if (!settings?.tableId) continue;
    ids.set(settings.tableId, newId());
    settings.tableId = ids.get(settings.tableId);
    if (!settings.name || isNameTaken(taken, settings.name)) settings.name = defaultTableName(taken);
    taken.push(settings.name);
  }
  for (const record of tables) {
    if (record.props?.cells) record.props.cells = retargetTableRefs(record.props.cells, ids);
  }
  return copy;
}
