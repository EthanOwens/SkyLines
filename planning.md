Things to change:
- Add ability to rename and delete themes via right click in theme editor
- Add table functionality (Likely having a tab in the top with all of these that shows up when you're focusing a table)
  - Where things live
    - Table tab in the top ribbon: appears only while a table is focused and holds the full set of controls, grouped as Format, Cell type, Data, Formulas and Table (name, style)
    - Right-click menu on a cell: quick actions as submenus, so it stays short
      - Insert: row above, row below, column left, column right
      - Delete: row, column (and the selected rows/columns when several are selected)
      - Clear, Cut, Copy, Paste
      - Format: number format, borders, wrap text, merge/unmerge
      - Cell type: normal, checkbox, dropdown, date
      - Sort, Hide/Unhide, Link, Comment, Insert chart from selection
    - Right-click on a column letter or row number: Insert, Delete, Sort (columns), Hide/Unhide, Auto-fit width (columns)

  - Formatting (Table tab, Format group; the common ones also in the right-click Format submenu)
    - Conditionals: conditional formatting rules on a range (greater/less than, between, equal to, contains text, is empty, or a custom formula) that set the fill and text color. Add, edit, reorder and delete rules from the Table tab
    - Adding colors options for cells: fill color from a theme-aware palette plus a custom color
    - Text styling per cell: bold, italic, strikethrough, text color, font size, horizontal alignment (left/center/right) and vertical alignment (top/middle/bottom)
    - Number formats: general, number with N decimals, thousands separators, currency, percent, date. Display only: the stored value stays the raw number so formulas keep working
    - Borders on a cell or range: all, outside, thick outside, none
    - Merge and unmerge cells (for titles and grouped headers)
    - Wrap text vs. letting long text spill into the next empty cell
    - Table styles: header-row toggle, striped rows, and a few preset styles that follow the current theme (like Excel's "Format as Table")

  - Cell types for a notes app (Table tab, Cell type group, and right-click Cell type)
    - Checkbox cells. A checked box counts as TRUE so COUNTIF and friends can count them (to-do tables, trackers)
    - Dropdown cells: pick from a list, shown as colored tags
      - The option list is customizable in the app: add, rename, reorder and delete options and choose each option's color
      - A list can apply to a single cell or a whole column; edit it from the Table tab or by right-clicking a dropdown cell
      - Decide: what happens to cells using an option that gets deleted (keep the text as a plain value?)
    - Date cells with a date picker (works with the date number format)
    - Links in cells: web links and links to my own notes and pages, reusing the existing Ctrl+K link / reference chips
    - Comments on cells: small corner marker, hover to read, edit from right-click

  - Working with data (Table tab, Data group; sort and hide also on header right-click)
    - Sort by a column ascending/descending, keeping each row together, with the header row left in place when it's on
    - Filter: dropdown on a header that hides rows that don't match
    - Fill handle: drag the corner of a selection to copy it or continue a pattern (1, 2, 3...; Mon, Tue...; dates). Needs relative/fixed references (see Formulas) first
    - Auto-fit column width: double-click a column border
    - Hide and unhide rows and columns
    - Rich copy and paste: paste tables from Excel, Google Sheets or web pages keeping their formatting, and copy out as a real table that pastes properly into Word or Docs (today only plain text goes either way)
    - Import and export CSV

  - Formulas (Table tab, Formulas group)
    - Comparisons and IF: =, <, >, <=, >=, <>, then IF, AND, OR, NOT, IFERROR. Conditional formatting's custom-formula rules need these
    - Selection summary: selecting numbers shows their sum, average and count without writing a formula
    - Formula bar in the Table tab: shows and edits the selected cell's raw formula, suggests function names while typing, and clicking a cell while typing a formula inserts its reference
    - Relative and fixed references (A1, $A$1, A$1, $A1): copying, pasting or filling a formula shifts relative references like Excel does
    - More functions: ROUND, ABS, SUMIF, COUNTIF, AVERAGEIF, VLOOKUP/XLOOKUP, CONCAT, LEN, UPPER, LOWER, TODAY, NOW

  - Chart from a selection: select a range, then Insert chart (Insert tab, or right-click) to place a bar, line or pie chart on the canvas next to the table. It updates when the table's values change

  - References between tables
    - Tables get a name (set and renamed in the Table tab, e.g. "Budget")
    - Cells can refer to another table's cells and ranges, e.g. =Budget!B4 or =SUM(Budget!B2:B10)
    - Renaming a table updates formulas that use it; deleting it turns them into #REF!

  - Rough order (dependencies): comparisons/IF before conditional formatting; relative/fixed references before the fill handle; table names before references between tables


BUG:
- When making an edit then swapping to another page and back to the same page with the edit the edit dissapears. If you click a different note then back to the note and page it often comes back, but not always
- When grabbing to move a text box it dissappears for a few seconds before coming back if you sling it around a bit



Big things to add:
- I would like to have a mobile app made for this. Grill me on the specifics of it. It should work with the syncing as well
