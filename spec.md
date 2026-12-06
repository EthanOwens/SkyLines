# Spreadsheet tables, theme renaming and two canvas bugs

Source: planning.md, 2026-12-02

## Goal

Turn canvas tables into a real everyday spreadsheet: a Table ribbon tab and tidier right-click menus, cell formatting and cell types suited to notes (checkboxes, dropdowns, dates, links, comments), sorting, filtering and filling, a much richer formula language, references between tables anywhere in the app, and charts. Before that, fix two canvas bugs (edits vanishing after switching pages, text boxes vanishing while dragged), guard against a newer build's data blanking a page on an older build, and let custom themes be renamed and deleted safely. The mobile app is a separate, later spec.

## Context

- **Shape of the app.** Tauri v2 around a Next.js static export. Verification, testing and gotchas follow `CLAUDE.md`. Every note opens on `/canvas` (`app/canvas/page.tsx`), which renders `components/sidebar/PageSidebar.tsx` and `<CanvasEditor key={note.id}>` (`components/canvas/CanvasEditor.tsx`). Per-device UI prefs live in small `lib/*.ts` localStorage helpers (`skylines:` prefix, try/catch, read after mount).
- **Page load and save.** The note-load effect in `CanvasEditor.tsx` (about lines 222-287) reads pages from SQLite and calls the store's `setPages`; it runs only when the note changes. `selectedPage` comes from the store, `<Tldraw key={selectedPage.id}>` remounts on every page switch, and `handleMount` (about 440-625) calls `editor.loadSnapshot(page.canvasData)` inside `try { } catch { /* start fresh */ }` (about 482-487). Autosave is an `editor.store.listen({source: "user", scope: "document"})` handler debounced 800 ms that calls `saveIfChanged` (about 522-537), which writes SQLite via `updatePage` (`lib/db/pages.ts`, sets `dirty = 1`) and then updates only `updatedAt` of the store's page entry (about line 535). A pending save is flushed on unmount (about 617-621). Remote changes are applied by `applyRemotePage` / `tryApplyRemoteRef` (about 328-405), deferred while a shape is being edited; the idle check is about lines 346-349. `PageSidebar.refresh` (about 66-78) is the only other thing that reloads `pages`.
- **Snapshots are fragile.** Canvas data is the full tldraw snapshot in `pages.canvas_data`, synced to Firestore `pages.canvasJson` (`lib/sync/push.ts`, `MAX_DOC_JSON_LENGTH = 1_000_000`, too-big docs fail). A record that fails validation or migration makes `loadSnapshot` throw, the page silently starts blank, and the next edit autosaves the blank page over the real one. Every new shape prop needs a migration (`up` sets the default, `down` deletes the key), following `RichTextShape.tsx` (about 117-135: `createShapePropsMigrationIds("rich-text", { AddLastEditedAt: 1 })`). tldraw `T.object` validators reject unknown keys. Don't name props `content`, `richText` or `text`: `lib/references/resolve.ts` (about 61-63) treats `content`/`richText` as Tiptap docs and `lib/history/search.ts` (about 24-33) indexes every `text` key.
- **Text boxes.** `components/canvas/RichTextShape.tsx`: `BaseBoxShapeUtil` subclass `rich-text` hosting a Tiptap 3 editor; content-sync effect about 499-506 calls `setContent` (Tiptap v3 emits an update by default), whose `onUpdate` (about 386-396) writes `content` and `lastEditedAt` as a user change. Drag handle about 630-636; `showChrome = isHovered || isEditing` (about 321). It sets the store's `activeEditor` while editing (about 473-495). `RichTextTool` (`components/canvas/RichTextTool.tsx`) handles click-to-edit for `rich-text` and `table`. tldraw is 4.5.12.
- **Table shape.** `components/canvas/TableShape.tsx` (about 1070 lines): props `w`, `h` (include gutters), `colWidths: number[]`, `rowHeights: number[]`, `cells: Record<string, string>` (keys like `"A1"`, raw typed text, `=` starts a formula, empty cells are deleted not stored). Migration sequence is empty (line 51), so the first new prop adds the table's first migration ID. Constants: `TABLE_GUTTER_WIDTH=36`, `TABLE_HEADER_HEIGHT=24`, `MIN_COL_WIDTH=40`, `MIN_ROW_HEIGHT=20`, `MAX_COLUMNS=100`, `MAX_ROWS=500`. Pure helpers at the top: `withSize`, `remapCells` (re-keys cells and runs `rewriteFormulaRefs`), `insertLines`, `deleteLines`, `moveLines`, `toTsv`, `parseTsv`. One component `TableShapeComponent` holds everything else: selection in local `useState` (`anchorPos`, `focusPos`, `multi` for Ctrl-toggled lines, `menu`, `moveDrop`, `editingCell`); the capture-phase `onGridPointerDown` edit gate; drag-select; a plain `<input>` cell editor (`startEdit`, `commit`, `onInputKeyDown`); `onGridKeyDown`; copy/cut/paste as `text/plain` TSV of raw text (`copyRange`, `pasteBlock`); `insertLine`, `deleteLine`, `startMove` (header drag-move), `startResize`; a hand-rolled portal context menu (about 1011-1069) whose items act on pointerdown so the edit session doesn't end, opened only while the table is being edited; a 7 px top drag bar; "+" buttons at the right and bottom edges. Rendering is one CSS grid; cells carry `data-cell`, `data-col`, `data-row`, headers `data-header`, `data-index`. `createCellDisplay` is rebuilt every render and every cell re-renders on each selection change, which gets slow on big tables. Every mutation is `editor.markHistoryStoppingPoint(label)` then `editor.updateShape` so tldraw undo works; the table never sets `activeEditor` (TopBar undo routes to the canvas when `activeEditor` is null). Never put selection or other UI state in shape props or meta: that creates history entries and triggers autosave.
- **Formula engine.** `lib/tables/formula.ts` (about 300 lines, no imports): `columnLabel`, `cellKey`, `parseCellKey`; `tokenize` (numbers, refs, names, `#REF!`, `+-*/(),:` only); recursive-descent `parse` to an AST (`num | ref | range | err | neg | bin | call`); `createCellDisplay(cells, cols, rows)` returns `(key) => string` with a cache and cycle detection; values are numbers only; errors are a thrown `FormulaError` (`#ERROR!`, `#REF!`, `#DIV/0!`, `#CYCLE!`); functions SUM, AVERAGE, MIN, MAX, COUNT are a hard-coded switch over flattened `number[]`. `rewriteFormulaRefs(value, map)` is a regex over raw text (`null` from `map` gives `#REF!`). `scripts/test-formula.mjs` tests it with `node:assert/strict` and imports the `.ts` file directly via Node 24 type stripping, so `lib/tables/*.ts` files used by it must stay importable by bare Node: relative imports with a `.ts` extension, no `@/` aliases, only erasable TS (no `enum`, `namespace`, parameter properties). Run it with `node scripts/test-formula.mjs`.
- **Ribbon.** `components/ribbon/Ribbon.tsx`: `type RibbonTab = "insert" | "format" | "draw"`, local `useState` tab, Draw only on `/canvas`, a fixed `h-24` ribbon with single-row `overflow-x-auto` bodies built from `FormatBtn` (tooltip plus ghost icon button), `Separator`, native `<select>`, swatches and `DropdownMenu`. The Insert tab has `insertTable()` (about 157-165). The Format tab drives only the Tiptap `activeEditor`. The Draw tab reads the canvas with `useValue` on `activeCanvasEditor`. An effect (about 581-613) switches the canvas tool to `rich-text` on tab changes. Clicking the ribbon does not end tldraw editing but does blur the table grid, and an open cell `<input>` commits on blur.
- **Store.** `stores/appStore.ts` (zustand): `activeEditor` (Tiptap), `activeCanvasEditor` (tldraw `Editor`), `linkDialogRequest` + `requestLinkDialog` (only `RichTextShape` listens), `availableThemes`, `selectedThemeId`, `pages`/`setPages`. Nothing table-related yet.
- **UI blocks.** `components/ui/` is shadcn on Base UI (`@base-ui/react`): `alert-dialog`, `button`, `collapsible`, `context-menu` (Root/Trigger only; `DropdownMenuContent` renders inside), `dialog`, `dropdown-menu` (with Sub/SubTrigger/SubContent, CheckboxItem, RadioGroup), `input`, `scroll-area`, `separator`, `switch`, `tooltip`. No popover wrapper (`components/theme/NoteColorPopover.tsx` imports `@base-ui/react/popover` directly), no select, no calendar. Colors: `lib/colors/noteColors.ts` (`noteColorVar(slot)` gives `var(--note-N)`, theme-aware) and `components/sidebar/ColorMenu.tsx` (swatch-grid submenu plus "None"); custom colors with `react-colorful` (`HexColorPicker`/`HexColorInput`, used in `components/editor/StickyNoteTopBar.tsx` and `components/theme/ThemeColorField.tsx`); fixed palettes `TEXT_COLORS`/`HIGHLIGHT_COLORS` in `components/ribbon/formatActions.ts`. `culori` is installed. Inline rename pattern: `components/sidebar/PageItem.tsx` (about 44-72, 175-189).
- **Links and references.** `lib/references/format.ts` (`Reference`, `formatReference`/`parseReference`, `skylines://kind/id`), `lib/references/navigate.ts` (`openReference(ref)`, `openWebLink(href)` for http(s)/mailto), `lib/references/useResolvedReference.ts` (title and existence), `components/editor/ReferenceChip.tsx` (`chipDisplayText`), `components/editor/ReferencePicker.tsx` (standalone `{search, onPick, userId}`), `components/editor/InsertLinkDialog.tsx` (Tiptap-bound; reuse its layout and its `stopReactPropagation` wrapper, about 112-114 and 237-248, which keeps dialog events away from tldraw). In text boxes a Ctrl/Cmd+click follows a link while editing.
- **Themes.** Custom themes are JSON files in `<appConfigDir>/themes/<id>.json` (`lib/themes/loader.ts`: `saveTheme`, `deleteThemeFile`), not synced. The active id is per device in localStorage (`lib/themes/selection.ts`, key `skylines:selectedThemeId`). Built-ins `light`, `dark`, `gruvbox-dark`, `off-white` (`lib/themes/builtin.ts`); `__system__` is the "System" pseudo-option in `components/topbar/AccountMenu.tsx` (its System branch of `handleThemeChange`, about 134-140, clears overrides and applies the OS theme). `components/theme/ThemeEditor.tsx` has a right-click menu (about 608-651: Copy values, Paste values, Delete for saved custom themes), `handleDeleteTheme` (about 533-553, no confirmation, undo snapshot via `pushUndoSnapshot`), an unsaved "New Theme" draft (`unsavedNewTheme`), and no rename. List rows are `<button>` triggers.
- **Tester notes.** Seed and inspect tables through the tldraw editor reached by the fiber walk in `CLAUDE.md`; read `editor.getShape(id).props`. Real drags, real keyboard focus and native dialogs are manual.

## Decisions

- **Scope:** everything in planning.md except the mobile app.
- **Edits lost on page switch:** the store's page entry gets the saved snapshot synchronously in `saveIfChanged`; Tiptap content-sync must not emit an update. Also fix `markPageSynced` clearing `dirty` for an edit saved while its push was in flight.
- **Failed page load:** never autosave a page whose snapshot failed to load; show a read-only notice instead, so a newer build's data can't be wiped by an older build.
- **Drag bug:** happens with one computer, so it's a rendering issue first; the task measures before fixing and also stops remote applies mid-drag.
- **Theme rename:** inline rename from the right-click menu for saved and unsaved custom themes; built-ins offer Duplicate instead. Delete asks for confirmation (AlertDialog), and deleting the active theme switches to System.
- **Table tab:** contextual tab that appears while a table is being edited; the ribbon auto-switches to it when editing a table starts and back to the previous tab when it ends.
- **Right-click menu:** keep the hand-rolled table menu (it must act on pointerdown so the edit session survives) and add nested submenus to it, rather than switching to Base UI context menus.
- **Selection** moves to the zustand store (`activeTable`), never into shape props.
- **Cell style storage:** one sparse `styles` prop keyed by cell, holding only non-default fields, with the full style schema defined once so later tasks don't each need a migration; table-level settings in a separate `settings` object prop defined the same way. Keep documents well under the 1 MB sync limit.
- **Fill colors:** theme-aware note-palette slots (stored as the slot, not the hex) plus a custom hex.
- **Number formats** are display-only; the stored value stays raw.
- **Dates** use a native `<input type="date">` editor and are stored as ISO `YYYY-MM-DD`; date formats: `2026-12-02`, `12/02/2026`, `02/12/2026`, `Dec 2, 2026`. Formulas treat ISO date text as a date serial number (days since 1899-12-30, like Excel) so `=A1+7` and TODAY work.
- **Checkboxes** store `TRUE`/`FALSE` and count as booleans in formulas.
- **Dropdown lists** are per table (applied to cells or whole columns), with editable options and colors; deleting an option leaves cells' text as plain text.
- **Sort** is a one-time reorder of rows (like Excel), undoable, keeping the header row in place when the header-row style is on.
- **Filters** are saved with the table (synced) and shown by a filter icon on the header; filtered and hidden rows are the same "not shown" mechanism but tracked separately.
- **Clipboard:** copy writes `text/plain` as displayed values (what Excel does) plus `text/html` as a real table carrying formatting and, in data attributes, the raw formulas and styles. Paste prefers SkyLines' own HTML (formulas, shifted relative references), then foreign HTML (Excel, Sheets, web: values plus bold, italic, strikethrough, text color, fill, alignment), then TSV.
- **References between tables** reach any table in any note. Every table has a name (default `Table1`, `Table2`, ... unique per account). Formulas show names but store a stable table id, so renaming never breaks them; a deleted table shows `#REF!`. Values for tables on other pages come from a local index built from SQLite and updated whenever a page is saved or pulled. Inserting or deleting rows and columns rewrites referencing formulas on other pages too (saved to those pages directly, not undoable from the current page).
- **Charts** use Recharts (3.x) as a new `chart` shape on the same page as its table; bar, line and pie; they update live.
- **CSV:** import via a file input into a new table; export via a save dialog, which adds `tauri-plugin-dialog`.

## Out of scope

- The mobile app.
- Multiple sheets per table, freeze panes, pivot tables, array formulas, named ranges other than table names.
- Tables or charts in sticky notes or the legacy text editor.
- Charts sourced from a table on another page.
- Hand-editing theme JSON beyond name; syncing themes.

## Tasks

### T1 Edits survive switching pages

Status: done
Depends on: none
Tester: yes, the stored snapshot and the canvas contents after a page switch are observable

Fix the confirmed cause: `saveIfChanged` in `components/canvas/CanvasEditor.tsx` updates only `updatedAt` in the store's `pages` entry, so remounting a page loads the snapshot from when the note was opened, and the next edit there writes that stale content back to SQLite. Make `saveIfChanged` (also used by the unmount flush) update the store entry's `canvasData` to the snapshot being saved synchronously, before awaiting `updatePage`, keeping the existing `.then` for `updatedAt`. In `RichTextShape.tsx`'s content-sync effect, call `setContent(..., { emitUpdate: false })` so syncing props into Tiptap never writes `content`/`lastEditedAt` as a user edit (opening or remote-applying a page must not save it). Also fix the push race: `markPageSynced` (`lib/db/pages.ts`, called from `lib/sync/push.ts`) must only clear `dirty` when the row's `updated_at` still equals the value that was pushed, so an edit saved during an in-flight push is pushed later. Check the same pattern for other `mark*Synced` helpers and fix them the same way.

Files: `components/canvas/CanvasEditor.tsx`, `components/canvas/RichTextShape.tsx`, `lib/db/pages.ts`, `lib/sync/push.ts`

Acceptance:
- After an edit on page A, switching to page B and back to A shows the edit every time, without switching notes.
- The store's `pages` entry for a page holds the latest saved snapshot right after a save or unmount flush.
- Opening a page with text boxes and making no change leaves its `updated_at` and `dirty` unchanged.
- `markPageSynced` leaves `dirty = 1` when the row changed after the push began.
- The verification commands in `CLAUDE.md` pass.

Test steps:
1. Create a canvas note with two pages. On page 1 add a text box with "alpha"; wait 1 s.
2. Click page 2, then page 1: "alpha" is there. Repeat three times, adding a word each time; every word survives.
3. Read the page row from SQLite: `canvas_data` contains the latest text.
4. Open page 2 without editing, note its `updated_at`, switch away and back: unchanged.
5. Delete the note you created.

### T2 A page that fails to load is never overwritten

Status: done
Depends on: T1
Tester: yes, a page with deliberately invalid canvas data can be created in the tester's own note

In `handleMount` (`CanvasEditor.tsx`), when `loadSnapshot` throws, don't start fresh silently: record that the page failed to load, log the error (with the page id) through the app's logger, show a non-dismissable notice over the canvas ("This page couldn't be opened. It may have been saved by a newer version of SkyLines. Update this computer, then reopen it."), make the canvas read-only for that page, and skip every save path for it (debounced autosave, unmount flush, the image-conversion save). Remote applies that load successfully clear the failure. This matters for every later table task, since each adds shape props that older builds can't read.

Files: `components/shell/AppLayout.tsx`, possibly `components/topbar/AccountMenu.tsx` (comment only)

Acceptance:
- A page whose `canvas_data` fails validation shows the notice, accepts no edits and its SQLite row is unchanged after interacting and switching away.
- Pages that load fine behave exactly as before.
- The verification commands pass.

Test steps:
1. Create a canvas note, add a text box, wait for the save.
2. Through `webview_execute_js`, write that page's `canvas_data` in SQLite with one shape record given an unknown prop (e.g. `props.bogus = 1`), then reload the note.
3. The notice shows and clicking or typing on the canvas changes nothing; the row's `canvas_data` and `updated_at` are unchanged after switching pages.
4. Delete the note you created.

### T3 Text boxes don't vanish while dragged

Status: done
Depends on: T1
Tester: yes, for the culling and remote-apply checks; the visual drag is manual

The user sees a text box disappear for a few seconds when dragged quickly, on a single computer. Investigate first: during a scripted drag (tldraw translating via synthetic pointer events) log `editor.getCulledShapes().has(id)`, the shape container's computed `display` and `opacity`, `editor.getSelectedShapeIds()`, and whether `applyRemotePage` runs; report findings in the task output. Then fix what's found, and in any case: make `tryApplyRemoteRef`'s idle check also require that the user isn't dragging or translating (`editor.inputs.isDragging`, or not in `select.idle`), and override `canCull()` to return false for `rich-text` (and `table`) shapes. If the evidence points at WebView2 painting (the content wrapper is an `overflow: auto` scroller with a contentEditable inside a transformed container), change the wrapper to `overflow: hidden` when not editing. Keep the change small and explain the evidence in a one-line comment.

Files: `components/canvas/RichTextShape.tsx`, `components/canvas/CanvasEditor.tsx`, `components/canvas/TableShape.tsx`

Acceptance:
- Remote page applies never run while a shape is being dragged.
- `RichTextShapeUtil` and `TableShapeUtil` don't cull.
- The task report states what the investigation found.
- The verification commands pass.

Test steps:
1. Create a canvas note with a text box. Dispatch a scripted drag of the box far across the canvas in many small moves; at each step the shape is not culled and its container is displayed.
2. Manual: grab a text box by its handle and sling it around quickly; it stays visible throughout.
3. Delete the note you created.

### T4 Rename and safely delete themes

Status: done
Depends on: none
Tester: yes, theme files and the list are observable; the rename input needs real focus, so typing may be partly manual

In `components/theme/ThemeEditor.tsx`, add Rename to the right-click menu for custom themes (saved and the unsaved new draft) and Duplicate for built-ins (creates `"<name> (Copy)"` like the existing fork-on-save). Rename is inline, following `components/sidebar/PageItem.tsx`: while renaming, render a non-button element with an `<input>` (a `<button>` can't contain one), select the text after the menu closes (the 10 ms `setTimeout` trick), Enter or blur commits, Escape cancels without closing the dialog, an empty name reverts. For a saved theme, write `{...savedTheme, name}` from `availableThemes` (not the dirty draft) with `saveTheme`, after `pushUndoSnapshot(oldTheme)`, then reload the list as the save path does; for the unsaved draft update `unsavedNewTheme`. Delete now asks first with `AlertDialog` ("Delete theme "X"? This can't be undone once the editor is closed."). Deleting the active theme switches the app to System the same way `AccountMenu`'s System branch does (clear overrides, apply the OS theme, persist and store `__system__`), and undoing that delete restores the previous selection too.

Files: `components/theme/ThemeEditor.tsx`, `components/topbar/AccountMenu.tsx` (extract the System switch into a shared helper, e.g. in `lib/themes/selection.ts`)

Acceptance:
- Right-clicking a custom theme offers Rename and Delete; a built-in offers Duplicate and no Rename or Delete.
- Renaming changes the name in the editor list and the account menu, persists across restart, and doesn't save unsaved color edits.
- Delete shows a confirmation; cancelling keeps the theme.
- Deleting the active theme leaves the app on System with the account menu showing System checked, also after restart.
- The verification commands pass.

Test steps:
1. Open the theme editor, create and save a theme "Test Theme".
2. Right-click it, Rename, enter "Renamed", Enter: the list and the account menu show "Renamed"; the theme file's `name` is "Renamed".
3. Right-click a built-in theme: Duplicate is offered, Rename and Delete aren't.
4. Select "Renamed" as the active theme, then Delete it and confirm: the file is gone and the active theme is System.
5. Delete any theme you created that remains.

### T5 Table code split and selection in the store

Status: done
Depends on: none
Tester: yes, a regression pass over existing table behaviour

No behaviour change; this prepares for the ribbon and every later table task. Move the pure grid helpers out of `TableShape.tsx` into `lib/tables/grid.ts` (bare-Node importable, see Context) and split the component into smaller pieces (e.g. grid rendering, cell editor, context menu, resize/move handlers) under `components/canvas/table/`. Move the selection (`anchor`, `focus`, `multi`) into the zustand store as `activeTable: { shapeId, anchor, focus, multi } | null`, owned by the table being edited using the same ownership guard RichTextShape uses for `activeEditor` (only clear it if you still own it), and cleared when editing ends. Add shared table actions (e.g. `lib/tables/actions.ts`: insert/delete lines, clear, apply grid) that take the tldraw editor and shape id so the ribbon can call them. Memoize cell rendering so a selection change doesn't re-render every cell (a cell re-renders only when its value, display or selected state changes), and memoize `createCellDisplay` per `cells` object.

Files: `components/canvas/TableShape.tsx`, `components/canvas/table/*` (new), `lib/tables/grid.ts` (new), `lib/tables/actions.ts` (new), `stores/appStore.ts`

Acceptance:
- Every T9-T11 table behaviour from the previous spec still works: editing with Enter/Tab/Escape, arrows and shift-extension, drag-select, header select and Ctrl-toggle, insert/delete/move/resize, "+" buttons, context menu, copy/cut/paste, formulas, undo.
- `activeTable` in the store reflects the selection while editing and is null otherwise.
- `node scripts/test-formula.mjs` passes and the verification commands pass.

Test steps:
1. Insert a table; type 1, 2, 3 in A1:A3 and `=SUM(A1:A3)` in A4: 6.
2. Shift-click A1 then B3: the store's `activeTable` covers A1:B3.
3. Insert a row above row 1 via the context menu: the sum moves to A5 and still shows 6. Undo with the top-bar button: back.
4. Paste "a\tb\nc\td" on B2: B2:C3 filled.
5. Click empty canvas: `activeTable` is null.
6. Delete the note you created.

### T6 Table ribbon tab and nested right-click menus

Status: done
Depends on: T5
Tester: yes, tab switching and menu structure are observable in the DOM

Add a contextual `"table"` tab to `Ribbon.tsx`, shown only while a table is the editing shape (derive with `useValue` on `activeCanvasEditor`). When a table starts being edited, switch to it, remembering the previous tab; when editing ends, return to the previous tab (unless the user picked another tab meanwhile). Lay it out in labelled groups that later tasks fill: Format, Cell type, Data, Formulas, Table. In this task put in: Insert (dropdown: row above/below, column left/right), Delete (dropdown: row(s), column(s)), Clear. Ribbon actions call `lib/tables/actions.ts` with the store's `activeTable`, then refocus the grid so keys keep working; make sure the existing tool-switching effect doesn't end the table edit. Restructure the table's right-click menu into nested submenus that open on hover or click, still acting on pointerdown: Insert > (row above, row below, column left, column right), Delete > (row, column; plural when several are selected), Clear, and Cut/Copy/Paste. Header right-click shows Insert, Delete and Clear for that line. Leave room for later items.

Files: `components/ribbon/Ribbon.tsx`, `components/ribbon/TableTab.tsx` (new), `components/canvas/table/*`, `lib/tables/actions.ts`

Acceptance:
- Starting to edit a table switches the ribbon to the Table tab; clicking empty canvas returns to the previous tab; the tab isn't listed when no table is being edited.
- Ribbon Insert/Delete/Clear act on the current selection, are one undo step each, and keep the table in edit mode.
- The cell right-click menu's top level shows Insert, Delete, Clear, Cut, Copy, Paste; Insert and Delete open submenus whose items work with a real mouse click.
- The verification commands pass.

Test steps:
1. Insert a table: the ribbon shows the Table tab selected. Click empty canvas: the previous tab is back.
2. Click cell B2, use the ribbon Insert > Column left: column B is empty and old B moved to C; the table is still being edited.
3. Right-click a cell: the menu's top level lists Insert and Delete with submenus; Delete > Row removes the row.
4. Delete the note you created.

### T7 Cell styling: text, alignment and fill

Status: done
Depends on: T6
Tester: yes, stored styles and computed styles are observable

Add the table's first migration with two props. `styles: Record<cellKey, CellStyle>` (sparse; only non-default fields; empty objects deleted) where `CellStyle` is defined once now with every optional field later tasks use: `bold`, `italic`, `strike`, `color`, `fill` (each color is either a note-palette slot name or `#rrggbb`), `fontSize`, `hAlign` (`left|center|right`), `vAlign` (`top|middle|bottom`), `wrap` (boolean), `numFmt` (string), `decimals`, `border` (`{top,right,bottom,left}` each `thin|thick|none`), `type` (`text|checkbox|dropdown|date`), `listId`, `link`, `comment`. And `settings` (table-level object, all optional, defined once now): `name`, `tableId`, `headerRow`, `striped`, `stylePreset`, `lists`, `columnTypes`, `hiddenRows`, `hiddenCols`, `filters`, `conditional`, `merges`. Validators exact; defaults `{}`; `down` deletes them. `styles` keys must remap with cells on insert/delete/move (extend `remapCells`). In this task implement only: bold, italic, strikethrough, text color, font size, horizontal and vertical alignment, and fill color, in the Table tab's Format group (buttons, a size select, color dropdowns: note palette swatches from `noteColorVar`, "None", and a custom color via `react-colorful`) and in a right-click Format submenu (bold/italic/strike, fill, text color, align). Ctrl/Cmd+B, Ctrl/Cmd+I and Ctrl/Cmd+Shift+X (strikethrough) work in the grid without passing to tldraw. Buttons show the state of the anchor cell.

Files: `components/canvas/TableShape.tsx`, `components/canvas/table/*`, `lib/tables/grid.ts`, `lib/tables/styles.ts` (new), `components/ribbon/TableTab.tsx`

Acceptance:
- A table saved before this task loads with `styles: {}` and `settings: {}`.
- Applying each style to a range stores only that field on those cells, renders it, survives reload, and is one undo step.
- Fill from a palette slot follows the theme when the theme changes.
- Inserting a row above a styled cell moves its style with it.
- The verification commands pass.

Test steps:
1. Insert a table, select A1:B2, press Bold in the Table tab: `styles` has `bold: true` for those four cells and the text renders bold.
2. Set fill to the first palette swatch and alignment to center: stored and visible; switch theme: the fill color changes with it.
3. Insert a row above row 1: the styles are now on A2:B3.
4. Reload and re-enter the note: styles are still there. Undo (top-bar) removes the last style change.
5. Delete the note you created.

### T8 Number formats, wrap text and borders

Status: done
Depends on: T7
Tester: yes, displayed text and computed borders are observable

Using the T7 schema: number formats `general`, `number` (with `decimals`, thousands separators), `currency` (`$`, decimals), `percent` (value × 100 with `%`), `date` (the four formats in Decisions; applies to ISO date text and to date serial numbers). Formatting is display-only (`lib/tables/format.ts`, bare-Node importable, with tests added to `scripts/test-formula.mjs`) and applies to formula results too; the editor input always shows the raw value. Increase/decrease decimals buttons. Wrap text: wrapped cells show multiple lines (row height doesn't auto-grow); unwrapped text spills into empty neighbours to the right, clipped at the next non-empty cell. Borders on a range: all, outside, thick outside, none, drawn without doubling at shared edges. Put these in the Format group and the right-click Format submenu (Number format submenu, Borders submenu, Wrap toggle).

Files: `lib/tables/format.ts` (new), `components/canvas/table/*`, `components/ribbon/TableTab.tsx`, `scripts/test-formula.mjs`

Acceptance:
- `1234.5` shows `1,234.50` as number with 2 decimals, `$1,234.50` as currency, `123450%` as percent; `0.125` as percent with 1 decimal shows `12.5%`; `2026-12-02` shows `Dec 2, 2026` in that date format.
- A formula result is formatted; editing shows the raw text.
- Long text spills into an empty right neighbour and stops at a filled one; wrapped text shows on several lines.
- Outside borders draw only the range's outer edges.
- `node scripts/test-formula.mjs` and the verification commands pass.

Test steps:
1. Insert a table; A1 = 1234.5; set Currency: `$1,234.50`. Double-click A1: the input shows `1234.5`.
2. B1 = `=A1*2` with Number, 0 decimals: `2,469`.
3. A2 = a long sentence: it spills over B2; type in B2: A2's text is clipped.
4. Select A1:B2, Borders > Outside: the outer edges have borders, the inner ones don't.
5. Delete the note you created.

### T9 Merge cells

Status: done
Depends on: T8
Tester: yes, merged spans are observable in the grid and stored settings

Add merge and unmerge (Format group and right-click Format submenu) stored in `settings.merges` as a list of ranges. A merge keeps the top-left cell's value and style and clears the others (confirm if any other cell has content). The merged area renders as one cell spanning the range (CSS grid spans); selection, arrow navigation and editing treat it as one cell; clicking any covered cell selects the merge. Insert/delete/move of rows or columns grows, shrinks, shifts or removes merges consistently (deleting the top-left line removes the merge). Copy of a merged range copies the value once.

Files: `components/canvas/table/*`, `lib/tables/grid.ts`, `lib/tables/merges.ts` (new), `components/ribbon/TableTab.tsx`

Acceptance:
- Merging A1:C1 shows one cell spanning three columns holding A1's value; B1 and C1 are cleared.
- Arrow right from the merge goes to D1; clicking B1 selects the merge.
- Inserting a column between A and B widens the merge to A1:D1; deleting row 1 removes it.
- Unmerge restores three separate cells with the value in A1.
- The verification commands pass.

Test steps:
1. Insert a table; A1 = "Title"; select A1:C1 and Merge: one wide cell "Title".
2. Click B1: the merge is selected; arrow right: D1 selected.
3. Insert a column left of B: the merge spans A1:D1.
4. Unmerge: A1 = "Title", B1:D1 empty and separate.
5. Delete the note you created.

### T10 Table styles

Status: done
Depends on: T7
Tester: yes, computed styles are observable

Table-level styling in the Table tab's Table group: Header row toggle (row 1 bold with a header fill, kept in place by sort later), Striped rows toggle, and 4-6 preset styles whose colors come from the current theme's note palette (e.g. based on one palette slot each), shown as small previews in a dropdown. Stored in `settings.headerRow`, `settings.striped`, `settings.stylePreset`. Per-cell styles from T7 always win over the table style.

Files: `components/canvas/table/*`, `lib/tables/styles.ts`, `components/ribbon/TableTab.tsx`

Acceptance:
- Header row on makes row 1 bold with the preset's header fill; striped rows alternate fill from row 2.
- Changing the theme recolors presets.
- A cell with its own fill keeps it over the stripe.
- The verification commands pass.

Test steps:
1. Insert a table, turn on Header row and Striped rows: row 1 bold and filled; rows 2, 4 have one fill, 3, 5 another.
2. Pick a different preset: colors change. Give B3 a custom fill: it keeps it.
3. Delete the note you created.

### T11 Formula engine: types, comparisons and logic

Status: done
Depends on: T5
Tester: yes, computed cell text is observable

Rework `lib/tables/formula.ts` so values are typed: number, string, boolean, error (errors as values, not thrown, so IFERROR can catch them), plus ranges for functions. Add string literals in double quotes (`""` escapes a quote), `TRUE`/`FALSE`, comparison operators `= <> < > <= >=` (strings compare case-insensitively), `&` concatenation, and percent literals (`50%`). Replace the function switch with a registry of functions that receive argument AST nodes and an evaluation context (so IF and IFERROR evaluate lazily). Implement IF, AND, OR, NOT, IFERROR, and keep SUM, AVERAGE, MIN, MAX, COUNT with Excel semantics (ranges skip text and blanks; direct text args that aren't numbers give `#VALUE!`). Add `#VALUE!` and `#NAME?` (unknown function). Coercion: blank is 0 or "" by context; booleans are 1/0 in arithmetic; text that looks like a number is a number in arithmetic; ISO date text becomes a date serial in arithmetic. Results display: booleans as `TRUE`/`FALSE`, strings as-is. Rewrite `rewriteFormulaRefs` to work on tokens, leaving string literals untouched. Extend `scripts/test-formula.mjs` substantially and add `"test:formula": "node scripts/test-formula.mjs"` to `package.json`.

Files: `lib/tables/formula.ts`, `scripts/test-formula.mjs`, `package.json`, `components/canvas/table/*` (only if the display API changes)

Acceptance:
- `=IF(A1>10,"big","small")`, `=AND(TRUE,1<2)`, `="a"&"b"`, `=IFERROR(1/0,"none")`, `=A1="x"` (case-insensitive), `=50%*10` give `big`/`small`, `TRUE`, `ab`, `none`, `TRUE`, `5`.
- `=FOO(1)` shows `#NAME?`; `=1+"x"` shows `#VALUE!`.
- Inserting a row doesn't change `"A1"` inside a string literal but does shift real references.
- All previous T11-era formulas still give the same results.
- `npm run test:formula` and the verification commands pass.

Test steps:
1. Insert a table; A1 = 15, B1 = `=IF(A1>10,"big","small")`: big. Change A1 to 5: small.
2. C1 = `=IFERROR(1/0,"none")`: none. D1 = `="A1 is "&A1`: `A1 is 5`.
3. Insert a row above row 1: B2 reads `=IF(A2>10,"big","small")`, D2 reads `="A1 is "&A2`.
4. Delete the note you created.

### T12 More formula functions

Status: done
Depends on: T11
Tester: yes, computed cell text is observable

Add to the registry: ROUND, ABS; SUMIF, COUNTIF, AVERAGEIF (criteria like `">5"`, `"<>x"`, `"text"`, wildcards `*` and `?`, optional sum range); VLOOKUP (exact and approximate match), XLOOKUP (lookup value, lookup range, return range, optional if-not-found; exact match), `#N/A` for not found; CONCAT (accepts ranges), LEN, UPPER, LOWER; TODAY and NOW (as date serials; recompute whenever the table re-renders and at least once a minute while the page is open). Tests for each in `scripts/test-formula.mjs`. Function names are case-insensitive.

Files: `lib/tables/formula.ts` (or `lib/tables/functions.ts`), `scripts/test-formula.mjs`

Acceptance:
- With 1..5 in A1:A5: `=SUMIF(A1:A5,">2")` 12, `=COUNTIF(A1:A5,"<>3")` 4, `=AVERAGEIF(A1:A5,">=4")` 4.5, `=ROUND(2.345,2)` 2.35, `=ABS(-3)` 3.
- `=VLOOKUP("b",D1:E3,2,FALSE)` and `=XLOOKUP("b",D1:D3,E1:E3)` return the matching value; a missing key gives `#N/A`, or the if-not-found argument for XLOOKUP.
- `=CONCAT(A1:A3)` 123, `=LEN("abc")` 3, `=UPPER("a")` A; `=TODAY()` formatted as a date shows today.
- `npm run test:formula` and the verification commands pass.

Test steps:
1. Insert a table; fill A1:A5 with 1..5 and check the SUMIF/COUNTIF/AVERAGEIF results above in column B.
2. D1:E3 = a/1, b/2, c/3; C1 = `=VLOOKUP("b",D1:E3,2,FALSE)`: 2; C2 = `=XLOOKUP("z",D1:D3,E1:E3,"none")`: none.
3. C3 = `=TODAY()` with a date format: today's date.
4. Delete the note you created.

### T13 Fixed references and formulas that shift when copied

Status: done
Depends on: T11
Tester: yes, pasted formula text is observable

Support `$A$1`, `A$1` and `$A1` in the tokenizer, parser and token-based rewrite (insert/delete/move keep the `$` markers and still adjust the reference). Add a `shiftFormula(text, dRows, dCols)` that moves relative parts only (a shift that goes off the grid gives `#REF!`). Copy/cut/paste inside SkyLines tables carries raw formulas (see T14 for the clipboard format; until then, the existing TSV path within the same table): pasting a formula shifts it by the offset between source and destination, like Excel; cut-and-paste moves formulas without shifting. F4 while editing a reference in the cell input cycles `A1 → $A$1 → A$1 → $A1`.

Files: `lib/tables/formula.ts`, `components/canvas/table/*`, `scripts/test-formula.mjs`

Acceptance:
- Copying B1 `=A1+$A$1` to B2 pastes `=A2+$A$1`; copying to C1 pastes `=B1+$A$1`.
- Inserting a row above row 1 turns `=$A$1` into `=$A$2`.
- Cut and paste keeps the formula text unchanged.
- `npm run test:formula` and the verification commands pass.

Test steps:
1. Insert a table; A1 = 1, A2 = 2, B1 = `=A1+$A$1`. Copy B1, paste on B2: B2 reads `=A2+$A$1` and shows 3.
2. Insert a row above row 1: B2 now reads `=A2+$A$2`.
3. Delete the note you created.

### T14 Copy and paste with formatting

Status: done
Depends on: T13, T8
Tester: yes, clipboard events can be dispatched with chosen data as in CLAUDE.md

Copy writes `text/plain` as displayed values in TSV (what Excel does) and `text/html` as a `<table>` with inline formatting (bold, italic, strike, color, fill, alignment, borders) whose root carries a SkyLines marker and, per cell, the raw text and style JSON in data attributes. Paste order: SkyLines HTML (raw formulas shifted per T13, styles applied), then foreign HTML from Excel, Google Sheets or web pages (values, plus bold, italic, strikethrough, text color, fill and alignment read from inline styles and `<b>/<i>/<s>` tags; Excel's class-based CSS from its `<style>` block where present), then TSV. Sanitize HTML by parsing with `DOMParser` and reading only text and the listed styles. Paste still grows the grid within the limits.

Files: `components/canvas/table/*`, `lib/tables/clipboard.ts` (new)

Acceptance:
- Copy of a bold `=1+1` cell puts `2` in `text/plain` and a table with bold styling and the raw formula in `text/html`.
- Pasting that HTML into another cell restores the formula (shifted) and bold.
- Pasting HTML `<table><tr><td style="font-weight:bold;background:#ff0000">x</td></tr></table>` gives a bold cell with a red custom fill.
- Pasting plain TSV still works.
- The verification commands pass.

Test steps:
1. Insert a table; A1 = `=1+1` bold. Dispatch copy on A1 and read both clipboard types.
2. Dispatch paste with the copied HTML on B2: B2 reads `=1+1`, shows 2 and is bold.
3. Dispatch paste with the foreign HTML above on C3: C3 is bold with fill `#ff0000`.
4. Delete the note you created.

### T15 Conditional formatting

Status: done
Depends on: T7, T11
Tester: yes, rule results are observable as computed styles

Rules in `settings.conditional`: an ordered list of `{ id, range, kind, value(s), style }` where kind is greater than, less than, between, equal to, not equal to, text contains, is empty, is not empty, or custom formula (a formula evaluated relative to the range's top-left cell, true when it returns TRUE or a non-zero number, using T13's shifting). Style sets fill and/or text color and optionally bold. A "Conditional formatting" dropdown in the Format group opens a manager dialog (wrapped in the `stopReactPropagation` pattern so it doesn't end the table edit) to add, edit, reorder and delete rules for the selected range or the whole table. Rules are evaluated on displayed values at render; the first matching rule wins and beats per-cell fill/color. Insert/delete/move adjust rule ranges like merges.

Files: `lib/tables/conditional.ts` (new), `components/canvas/table/*`, `components/ribbon/TableTab.tsx`, `components/ribbon/ConditionalFormattingDialog.tsx` (new)

Acceptance:
- A rule "greater than 10, red fill" on A1:A5 colors exactly the cells above 10 and updates when values change.
- A custom-formula rule `=$B1="done"` on A1:C5 colors whole rows whose B is "done".
- Rule order decides which applies; deleting a rule removes its effect; rules survive reload.
- The verification commands pass.

Test steps:
1. Insert a table; A1:A5 = 5, 15, 8, 20, 1. Add rule greater than 10 with a red fill on A1:A5: A2 and A4 are red.
2. Change A3 to 30: A3 turns red.
3. B2 = done; add a custom rule `=$B1="done"` on A1:C5 with green: row 2 is green (first rule still wins on A2 if ordered first; reorder and check).
4. Delete the note you created.

### T16 Formula bar and selection summary

Status: done
Depends on: T11, T6
Tester: yes, the formula bar and summary text are observable; real typing focus may be partly manual

In the Table tab's Formulas group add a formula bar: shows the anchor cell's address and raw text; editing it and pressing Enter commits to that cell (Escape cancels). While typing a formula in the cell input or the bar, show function-name suggestions (from the registry, with a one-line signature) that Tab or click inserts, and clicking or drag-selecting cells inserts their reference or range at the caret (the table doesn't change selection while a formula is being composed). Add a selection summary (in the Table tab, right side): for a selection with two or more cells, show Sum, Average and Count of numeric cells (Count counts non-empty cells), formatted with the anchor's number format.

Files: `components/ribbon/TableTab.tsx`, `components/ribbon/FormulaBar.tsx` (new), `components/canvas/table/*`, `lib/tables/formula.ts` (export the function list with signatures)

Acceptance:
- Selecting a formula cell shows its raw text in the bar; editing in the bar updates the cell.
- Typing `=SU` lists SUM, SUMIF; Tab inserts `SUM(`.
- While composing `=SUM(`, drag-selecting A1:A3 inserts `A1:A3`.
- Selecting 1, 2, 3 and "x" shows Sum 6, Average 2, Count 4.
- The verification commands pass.

Test steps:
1. Insert a table; A1:A3 = 1, 2, 3, A4 = x. Select A1:A4: the summary shows Sum 6, Average 2, Count 4.
2. Select A1; the bar shows `A1` and `1`. Type 10 in the bar and Enter: A1 = 10.
3. Start editing B1 with `=SU`: suggestions include SUM. Manual: pick SUM, drag A1:A3, close the bracket, Enter: B1 = 15.
4. Delete the note you created.

### T17 Checkbox and date cells

Status: done
Depends on: T8, T11
Tester: yes, cell values and rendering are observable; the native date picker is manual

Add a Cell type group in the Table tab and a right-click Cell type submenu: Normal, Checkbox, Dropdown (T18), Date. Type is per cell (`style.type`) or per column (`settings.columnTypes`, applying to all rows below the header row when it's on). Checkbox cells render a checkbox; clicking it or pressing Space toggles `TRUE`/`FALSE` (one undo step) without entering text editing; formulas see booleans (`=COUNTIF(A1:A5,TRUE)` counts checked). Date cells edit with a native `<input type="date">` and store ISO `YYYY-MM-DD`, displayed with the cell's date format (default `Dec 2, 2026`); typing a date in common formats into a Normal cell doesn't convert it.

Files: `components/canvas/table/*`, `components/ribbon/TableTab.tsx`, `lib/tables/styles.ts`

Acceptance:
- Setting column A to Checkbox shows checkboxes in A (below the header when on); clicking one stores `TRUE` and clicking again `FALSE`.
- `=COUNTIF(A1:A5,TRUE)` counts checked boxes.
- A Date cell opens a date input and stores ISO text; `=B1+7` on a date gives a date a week later when formatted as a date.
- The verification commands pass.

Test steps:
1. Insert a table; right-click header A, Cell type > Checkbox. Click A1 and A3's boxes: A1 and A3 store TRUE. B1 = `=COUNTIF(A1:A5,TRUE)`: 2.
2. Set C1 to Date; set its value to 2026-12-02 (through the input): C1 shows Dec 2, 2026. D1 = `=C1+7` with a date format: Dec 9, 2026.
3. Delete the note you created.

### T18 Dropdown cells with editable option lists

Status: done
Depends on: T17
Tester: yes, lists and stored values are observable; the dropdown UI is clickable in the DOM

Per-table option lists in `settings.lists`: `{ id, name, options: [{ id, label, color }] }`. Choosing Cell type > Dropdown on a cell or column asks for a list (existing one or "New list") and sets `style.listId` or the column type with a list. Dropdown cells render their value as a colored tag (color from the option, palette slot or hex) with a small chevron; clicking the chevron or pressing Alt+Down/Enter opens a menu of options plus "Clear"; picking stores the option's label text. "Edit list..." (right-click on a dropdown cell and in the Cell type group) opens a dialog to add, rename (renaming updates cells using it), reorder (drag or up/down), recolor and delete options; deleting an option leaves cells' text as plain text without a tag. Typing a value that isn't an option is allowed and shown without a tag.

Files: `components/canvas/table/*`, `components/ribbon/TableTab.tsx`, `components/ribbon/DropdownListDialog.tsx` (new), `lib/tables/lists.ts` (new)

Acceptance:
- Creating a list To do / Doing / Done and applying it to column C shows tags with their colors in C.
- Picking "Doing" from a cell's menu stores `Doing` in that cell.
- Renaming "Doing" to "In progress" in the editor updates cells holding "Doing"; deleting "Done" leaves "Done" cells as plain untagged text.
- Lists survive reload and copying the table (duplicate shape) copies its lists.
- The verification commands pass.

Test steps:
1. Insert a table; Cell type > Dropdown on column C, new list with To do, Doing, Done.
2. Open C2's menu and pick Doing: C2 = "Doing" with its tag color.
3. Edit list: rename Doing to In progress: C2 = "In progress". Delete Done after setting C3 to Done: C3 still shows "Done", untagged.
4. Delete the note you created.

### T19 Links and comments in cells

Status: done
Depends on: T7
Tester: yes, stored link/comment fields and the follow action are observable

Links: Ctrl/Cmd+K in the grid, the Insert tab's Insert link button (branch on the active table), and right-click Link open a small dialog for the selected cell, reusing `ReferencePicker` for notes/pages and a URL field (layout and `stopReactPropagation` from `InsertLinkDialog`). Store `style.link` as a `skylines://` reference or an http(s)/mailto URL. A linked cell shows its text underlined in the link color (or the referenced note/page title when the cell is empty, via `useResolvedReference`); Ctrl/Cmd+click follows it (`openReference` / `openWebLink`), a plain click selects. Remove link in the menu. Comments: right-click Comment > Add/Edit/Delete stores `style.comment` (plain text); a cell with a comment shows a small corner triangle and shows the comment in a tooltip on hover.

Files: `components/canvas/table/*`, `components/canvas/table/CellLinkDialog.tsx` (new), `components/ribbon/Ribbon.tsx`, `components/ribbon/TableTab.tsx`

Acceptance:
- Linking A1 to another note stores its reference; Ctrl+click A1 opens that note; a plain click only selects.
- Linking B1 to `https://example.com` and Ctrl+clicking calls `openWebLink`.
- A comment on C1 shows a corner marker and its text on hover; deleting it removes both.
- The verification commands pass.

Test steps:
1. Create two canvas notes. In the first, insert a table; select A1, press Ctrl+K (or right-click Link), pick the second note: A1 shows its title, underlined.
2. Ctrl+click A1: the second note opens.
3. Back in the first note, add a comment "check" to C1: a marker appears; hovering shows "check".
4. Delete both notes you created.

### T20 Sort and hide rows and columns

Status: done
Depends on: T9
Tester: yes, row order and hidden lines are observable

Sort ascending/descending by the anchor's column (Data group, column header right-click, and cell right-click Sort) reorders whole rows of the table, or of the selected rows when several rows are selected, keeping the header row in place when it's on. Numbers before text, blanks last, text case-insensitive, stable. Sorting moves cells, styles and row heights and rewrites formula references like a row move (reuse the move remap). Refuse (with a toast) if merges cross the sorted rows. Hide/Unhide rows and columns (header right-click and Data group): stored in `settings.hiddenRows`/`hiddenCols`, hidden lines render with zero size and a small double-line marker on the neighbouring header that unhides on click; formulas still see hidden cells; copy skips hidden lines. Insert/delete/move adjust hidden indices.

Files: `components/canvas/table/*`, `lib/tables/grid.ts`, `lib/tables/sort.ts` (new), `components/ribbon/TableTab.tsx`

Acceptance:
- Sorting A1:B4 (header on) by column A ascending with A = Name, c, a, b keeps "Name" first, then a, b, c, with each B value staying in its row.
- A formula referring to a moved cell follows it.
- Hiding column B hides it, a marker appears, clicking it unhides; `=SUM(B1:B3)` still counts hidden values.
- The verification commands pass.

Test steps:
1. Insert a table, header row on; A1:B4 = Name/Qty, c/3, a/1, b/2. Sort A ascending: rows read a/1, b/2, c/3 under the header.
2. Hide column B: it disappears; click the marker: it's back.
3. Undo the sort (top-bar): original order.
4. Delete the note you created.

### T21 Filter

Status: done
Depends on: T20
Tester: yes, filtered rows are observable

A Filter toggle in the Data group adds a filter button to each header cell of row 1 (works best with the header row on; filters apply to rows below row 1). The button opens a menu listing the column's distinct displayed values with checkboxes (Select all, plus "(Blanks)") and a text "contains" box; applying stores `settings.filters[col]` and hides non-matching rows (separately from manually hidden rows). Active filters show a filled filter icon. Clear filter per column and Clear all. Filters are saved and synced; editing a cell so it no longer matches doesn't hide it until the filter is reapplied (like Excel). Formulas see filtered rows; copy skips them. Insert/delete/move adjust filter columns.

Files: `components/canvas/table/*`, `lib/tables/filter.ts` (new), `components/ribbon/TableTab.tsx`

Acceptance:
- Filtering column B to only "done" hides other rows; the icon shows active; the filter survives reload.
- Clearing the filter shows all rows; manually hidden rows stay hidden.
- The verification commands pass.

Test steps:
1. Insert a table, header row on; B1 = Status, B2:B5 = done, todo, done, (blank). Turn on Filter, open B's filter, keep only done: rows 3 and 5 hidden.
2. Reload and re-enter: still filtered. Clear filter: all rows visible.
3. Delete the note you created.

### T22 Fill handle and auto-fit width

Status: done
Depends on: T13, T20
Tester: yes, scripted drags of the handle and resulting values are observable; feel is manual

Draw a small square fill handle at the bottom-right of the selection while editing. Dragging it down/up or right/left extends the selection's contents along that axis (pointer capture, highlight of the target range, grows the grid within limits): a single number copies; two or more numbers with a constant step continue the series; text ending in a number continues (Item 1, Item 2); day and month names continue (Mon, Tue; January, February; abbreviated and full, case kept); ISO dates step by day (or by the detected step); formulas copy with relative references shifted (T13); styles copy; anything else repeats the pattern. Ctrl while dragging copies without a series. Double-clicking a column header's right border auto-fits that column to its widest displayed content (header text included, within min/max), measured with a canvas text-measure or a hidden element; with several columns selected it fits each.

Files: `components/canvas/table/*`, `lib/tables/fill.ts` (new, bare-Node importable, with tests), `scripts/test-formula.mjs`

Acceptance:
- Filling 1, 2 down to row 5 gives 1..5; filling "Mon" right 3 cells gives Tue, Wed, Thu; filling `=A1*2` down gives `=A2*2`, `=A3*2`.
- Filling 5 down copies 5; Ctrl-fill 1, 2 repeats 1, 2.
- Double-clicking B's border sizes B to its longest text.
- `npm run test:formula` and the verification commands pass.

Test steps:
1. Insert a table; A1 = 1, A2 = 2; select A1:A2 and drag the fill handle to A5 (scripted pointer events on the handle): A3:A5 = 3, 4, 5.
2. B1 = `=A1*2`; fill to B3: B3 reads `=A3*2`.
3. C1 = a long sentence; double-click the C/D header border: column C widens to fit.
4. Delete the note you created.

### T23 Import and export CSV

Status: done
Depends on: T5
Tester: partly, import through a dispatched file input change can be observed; the native save dialog is manual

Add `tauri-plugin-dialog` (Rust crate, npm package, `.init()` in `src-tauri/src/lib.rs`, and `dialog:allow-save` in the `main` window's capability file). Insert tab: "Import CSV" (hidden file input like Insert image) parses the file (RFC 4180: quotes, embedded commas and newlines, CRLF; comma or semicolon detected from the first line; UTF-8 BOM stripped) into a new table at the viewport center, sized to the data within the table limits (warn and truncate beyond). Table tab Data group: "Export CSV" opens a save dialog (default name from the table name or "table.csv") and writes displayed values (formulas exported as results), quoting as needed, via the fs plugin. Make sure the fs capability allows writing to the chosen path (the save dialog's path is permitted by the dialog plugin's scope; add the needed fs scope otherwise).

Files: `src-tauri/Cargo.toml`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/*.json`, `package.json`, `components/ribbon/Ribbon.tsx`, `components/ribbon/TableTab.tsx`, `lib/tables/csv.ts` (new, with tests in `scripts/test-formula.mjs`)

Acceptance:
- Importing a CSV with a quoted field containing a comma and a newline creates a table with those exact values.
- Exporting a table writes a CSV whose re-import gives the same displayed values.
- `cargo check`, `npm run test:formula` and the verification commands pass.

Test steps:
1. Create a canvas note. Dispatch the Import CSV input change with a `File` containing `name,qty\n"a, b",1\n"c\nd",2`: a 2x3 table appears with `a, b` and a two-line `c d` cell.
2. Manual: Export CSV, save to Desktop, open the file: matches the table.
3. Delete the note you created.

### T24 Table names and references between tables

Status: done
Depends on: T11, T13
Tester: yes, formulas across tables and pages are observable

Every table gets a stable `settings.tableId` (generated on create, regenerated when a shape is duplicated or pasted) and a `settings.name` (default the lowest free `TableN`, unique per account; editable in the Table tab's Table group, rejecting a name already used). Build a local table index (`lib/tables/index.ts`) mapping tableId → {name, noteId, pageId, shapeId, cells, size}: filled from all pages in SQLite on first use, updated when a page is saved (from `saveIfChanged`) or pulled (`lib/sync/pull.ts` page applies) and when a page is deleted; tables on the open page come live from the editor. Formula syntax: `Name!A1`, `Name!A1:B3`, quoted `'My Table'!A1` for names with spaces. On commit, the cell stores the reference with the id (e.g. `[[tbl:<tableId>]]!A1`, never shown to the user); display and editing convert back to the current name. Unknown names give `#NAME?`; a deleted table gives `#REF!`. Evaluation of another table's cells uses its own cells and the same engine, with cycle detection across tables. Values from tables on other pages update when those pages are saved, pulled or opened. Insert, delete, move and sort in a table rewrite references to it everywhere: tables on the same page through the editor in the same undo step; tables on other pages by finding the referencing tables through the index (keep a reverse map of which tables reference which tableId), rewriting their stored formulas in those pages' snapshots and saving them with `updatePage` so they sync. Changes to other pages aren't undoable from this page; say so in a one-line comment.

Files: `lib/tables/index.ts` (new), `lib/tables/formula.ts`, `components/canvas/table/*`, `components/canvas/CanvasEditor.tsx`, `lib/sync/pull.ts`, `components/ribbon/TableTab.tsx`, `scripts/test-formula.mjs`

Acceptance:
- Two tables on one page named Budget and Summary: `=Budget!B2` in Summary shows Budget's B2 and updates as it changes.
- Renaming Budget to Costs changes the formula's text to `=Costs!B2` and keeps the value.
- A table on another note is reachable by name, and its value updates after that note's page is edited and saved.
- Deleting the referenced table shows `#REF!`; an unknown name shows `#NAME?`; a cross-table cycle shows `#CYCLE!`.
- Duplicating a table gives the copy a new id and a new unique name.
- `npm run test:formula` and the verification commands pass.

Test steps:
1. Create a canvas note; insert two tables; name them Budget and Summary. Budget B2 = 10; Summary A1 = `=Budget!B2*2`: 20.
2. Rename Budget to Costs: Summary A1 reads `=Costs!B2*2` and shows 20.
3. Create a second note with a table named Other, B1 = 5, wait for the save. Back in the first note, Summary A2 = `=Other!B1`: 5. Change Other!B1 to 7 in the second note, return: 7.
4. Delete Costs: Summary A1 shows `#REF!`.
5. Delete both notes you created.

### T25 Charts from a selection

Status: todo
Depends on: T11, T24
Tester: yes, the chart shape and its rendered series are observable in the DOM

Add Recharts 3.x (a release at least two weeks old) and a new `chart` tldraw shape (`components/canvas/ChartShape.tsx`, registered in `shapeUtils`, with a versioned migration sequence and exact validators): props `w`, `h`, `kind` (`bar|line|pie`), `tableId`, `range`, `title`, `headerRow`, `seriesInColumns`. "Insert chart" in the Insert tab and in the cell right-click menu creates a chart from the selected range to the right of the table, using the first row as series names and the first column as categories when they're text. The chart reads values live from the table on the same page (via the table index's live data for the open page) and updates as cells change; formulas use displayed values; non-numbers are skipped. A chart toolbar (when the chart is selected, in a contextual Chart group or the shape's own small header) changes kind and title and re-picks the range. Colors come from the theme's note palette. If the table is deleted the chart shows "Data source missing". Make sure `lib/references/resolve.ts` labels charts "Chart" and nothing else that inspects shapes throws on a `chart`.

Files: `package.json`, `components/canvas/ChartShape.tsx` (new), `components/canvas/CanvasEditor.tsx`, `components/ribbon/Ribbon.tsx`, `components/canvas/table/*`, `lib/references/resolve.ts`

Acceptance:
- Selecting A1:B4 (header Month/Sales, three rows) and Insert chart creates a bar chart with three bars labelled by month.
- Changing a sales value updates the bar; switching kind to line and pie works; the chart survives reload.
- Deleting the table shows "Data source missing".
- The verification commands pass.

Test steps:
1. Insert a table; A1:B4 = Month/Sales, Jan/10, Feb/20, Mar/15. Select A1:B4 and Insert chart: a chart shape appears with three bars.
2. Change B3 to 40: the Feb bar grows (its rendered height changes).
3. Switch to pie: three slices. Reload and re-enter: still there.
4. Delete the table: the chart shows "Data source missing".
5. Delete the note you created.

## Progress

<!-- /kit:dev-loop adds one line here per finished task, in the same commit as the task. -->
- [x] T1 Edits survive switching pages
- [x] T2 A page that fails to load is never overwritten
- [x] T3 Text boxes don't vanish while dragged
- [x] T4 Rename and safely delete themes
- [x] T5 Table code split and selection in the store
- [x] T6 Table ribbon tab and nested right-click menus
- [x] T7 Cell styling: text, alignment and fill
- [x] T8 Number formats, wrap text and borders
- [x] T9 Merge cells
- [x] T10 Table styles
- [x] T11 Formula engine: types, comparisons and logic
- [x] T12 More formula functions
- [x] T13 Fixed references and formulas that shift when copied
- [x] T14 Copy and paste with formatting
- [x] T15 Conditional formatting
- [x] T16 Formula bar and selection summary
- [x] T17 Checkbox and date cells
- [x] T18 Dropdown cells with editable option lists
- [x] T19 Links and comments in cells
- [x] T20 Sort and hide rows and columns
- [x] T21 Filter
- [x] T22 Fill handle and auto-fit width
- [x] T23 Import and export CSV
- [x] T24 Table names and references between tables
