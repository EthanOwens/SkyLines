// Table clipboard formats. Everything but parseClipboardHtml is DOM-free so bare Node can test it
// (relative imports with a .ts extension, no "@/" aliases, erasable TypeScript only).

import type { Pos } from "./grid.ts";
import type { BorderStyle, CellStyle } from "./styles.ts";

export type ClipCell = { raw: string; style?: CellStyle };

export type ClipBlock = {
  rows: ClipCell[][];
  // Set for SkyLines' own HTML: where the copy started, and whether it was a cut.
  source?: { origin: Pos; cut: boolean };
  // HTML pastes overwrite the destination styles; text pastes leave them alone.
  styled?: boolean;
};

export const SKYLINES_MARKER = "data-skylines-table";
const HTML_PREFIX = "<!DOCTYPE html><html><body><!--StartFragment-->";
const HTML_SUFFIX = "<!--EndFragment--></body></html>";

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const BORDER_SIDES = ["top", "right", "bottom", "left"] as const;

export function cellCss(style: CellStyle | undefined, resolveColor: (c: string) => string): string {
  if (!style) return "";
  const css: string[] = [];
  if (style.bold) css.push("font-weight:bold");
  if (style.italic) css.push("font-style:italic");
  if (style.strike) css.push("text-decoration:line-through");
  if (style.color) css.push(`color:${resolveColor(style.color)}`);
  if (style.fill) css.push(`background-color:${resolveColor(style.fill)}`);
  if (style.hAlign) css.push(`text-align:${style.hAlign}`);
  if (style.vAlign) css.push(`vertical-align:${style.vAlign}`);
  for (const side of BORDER_SIDES) {
    const b = style.border?.[side];
    if (b === "thin" || b === "thick") css.push(`border-${side}:${b === "thick" ? 2 : 1}px solid #000000`);
  }
  return css.join(";");
}

// `rows` holds the raw text, style and displayed value of each copied cell.
export function buildCopyHtml(
  rows: (ClipCell & { display: string })[][],
  source: { origin: Pos; cut: boolean },
  resolveColor: (c: string) => string,
): string {
  const body = rows
    .map((row) => {
      const tds = row
        .map((cell) => {
          const attrs = [`data-raw="${escapeHtml(cell.raw)}"`];
          if (cell.style && Object.keys(cell.style).length) {
            attrs.push(`data-style="${escapeHtml(JSON.stringify(cell.style))}"`);
          }
          const css = cellCss(cell.style, resolveColor);
          if (css) attrs.push(`style="${css}"`);
          return `<td ${attrs.join(" ")}>${escapeHtml(cell.display).replace(/\r?\n/g, "<br>")}</td>`;
        })
        .join("");
      return `<tr>${tds}</tr>`;
    })
    .join("");
  const marker = `${SKYLINES_MARKER}="1" data-origin="${source.origin.col},${source.origin.row}"${source.cut ? ' data-cut="1"' : ""}`;
  return `${HTML_PREFIX}<table ${marker}><tbody>${body}</tbody></table>${HTML_SUFFIX}`;
}

const ALIGNS = ["left", "center", "right"];
const V_ALIGNS = ["top", "middle", "bottom"];
const COLOR_RE = /^(note-\d+|#[0-9a-fA-F]{6})$/;

// Keeps only fields with the right type, since the JSON comes from the clipboard.
export function sanitizeStyle(value: unknown): CellStyle | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  const out: CellStyle = {};
  if (v.bold === true) out.bold = true;
  if (v.italic === true) out.italic = true;
  if (v.strike === true) out.strike = true;
  if (v.wrap === true) out.wrap = true;
  if (typeof v.color === "string" && COLOR_RE.test(v.color)) out.color = v.color;
  if (typeof v.fill === "string" && COLOR_RE.test(v.fill)) out.fill = v.fill;
  if (typeof v.hAlign === "string" && ALIGNS.includes(v.hAlign)) out.hAlign = v.hAlign as CellStyle["hAlign"];
  if (typeof v.vAlign === "string" && V_ALIGNS.includes(v.vAlign)) out.vAlign = v.vAlign as CellStyle["vAlign"];
  if (typeof v.fontSize === "number" && v.fontSize > 0 && v.fontSize < 200) out.fontSize = v.fontSize;
  if (typeof v.numFmt === "string") out.numFmt = v.numFmt.slice(0, 40);
  if (typeof v.decimals === "number" && v.decimals >= 0 && v.decimals <= 10) out.decimals = v.decimals;
  if (typeof v.type === "string" && ["text", "checkbox", "dropdown", "date"].includes(v.type)) {
    out.type = v.type as CellStyle["type"];
  }
  if (typeof v.listId === "string") out.listId = v.listId.slice(0, 80);
  if (typeof v.link === "string") out.link = v.link.slice(0, 2000);
  if (typeof v.comment === "string") out.comment = v.comment.slice(0, 2000);
  if (v.border && typeof v.border === "object") {
    const border: NonNullable<CellStyle["border"]> = {};
    for (const side of BORDER_SIDES) {
      const b = (v.border as Record<string, unknown>)[side];
      if (b === "thin" || b === "thick" || b === "none") border[side] = b as BorderStyle;
    }
    if (Object.keys(border).length) out.border = border;
  }
  return Object.keys(out).length ? out : undefined;
}

const NAMED_COLORS: Record<string, string> = {
  black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff",
  yellow: "#ffff00", orange: "#ffa500", purple: "#800080", gray: "#808080", grey: "#808080",
  lime: "#00ff00", aqua: "#00ffff", cyan: "#00ffff", fuchsia: "#ff00ff", magenta: "#ff00ff",
  maroon: "#800000", navy: "#000080", olive: "#808080", silver: "#c0c0c0", teal: "#008080",
  pink: "#ffc0cb", brown: "#a52a2a",
};

// "#rrggbb" for hex, rgb() and a few named colors; null for anything else (transparent, windowtext, ...).
export function cssColorToHex(value: string): string | null {
  const v = value.trim().toLowerCase().replace(/\s*!important$/, "");
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v);
  if (hex) {
    const h = hex[1];
    return `#${h.length === 3 ? [...h].map((ch) => ch + ch).join("") : h}`;
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(v);
  if (rgb) {
    if (rgb[4] !== undefined && parseFloat(rgb[4]) === 0) return null;
    return `#${[rgb[1], rgb[2], rgb[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`;
  }
  return NAMED_COLORS[v] ?? null;
}

export function parseDeclarations(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of css.split(";")) {
    const i = part.indexOf(":");
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  return out;
}

// The supported formatting in a set of CSS declarations.
export function styleFromDeclarations(decl: Record<string, string>): CellStyle {
  const style: CellStyle = {};
  const weight = decl["font-weight"]?.toLowerCase();
  if (weight && (weight === "bold" || weight === "bolder" || Number(weight) >= 600)) style.bold = true;
  if (decl["font-style"]?.toLowerCase().startsWith("italic")) style.italic = true;
  const deco = `${decl["text-decoration"] ?? ""} ${decl["text-decoration-line"] ?? ""}`.toLowerCase();
  if (deco.includes("line-through")) style.strike = true;
  const color = decl.color && cssColorToHex(decl.color);
  if (color) style.color = color;
  const bg = decl["background-color"] ?? decl.background?.split(/\s+(?![^(]*\))/).find((p) => cssColorToHex(p));
  const fill = bg && cssColorToHex(bg);
  if (fill) style.fill = fill;
  const align = decl["text-align"]?.toLowerCase();
  if (align === "left" || align === "center" || align === "right") style.hAlign = align;
  return style;
}

// Class rules from a <style> block (Excel's cell formats): `.xl65 {…}` and `td.xl65 {…}`.
export function parseClassRules(css: string): Record<string, Record<string, string>> {
  const rules: Record<string, Record<string, string>> = {};
  const clean = css.replace(/<!--|-->/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of clean.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const decl = parseDeclarations(m[2]);
    for (const selector of m[1].split(",")) {
      const cls = /^\s*(?:td|th)?\.([\w-]+)\s*$/.exec(selector);
      if (cls) rules[cls[1]] = { ...rules[cls[1]], ...decl };
    }
  }
  return rules;
}

// Pastes of SkyLines HTML shift formulas by this offset; a cut and everything else move nothing.
export function pasteOffset(source: ClipBlock["source"], dest: Pos): { dRows: number; dCols: number } {
  if (!source || source.cut) return { dRows: 0, dCols: 0 };
  return { dRows: dest.row - source.origin.row, dCols: dest.col - source.origin.col };
}

const cleanText = (s: string) => s.replace(/ /g, " ");

// Reads a table out of clipboard HTML: the SkyLines format first, else values and basic formatting
// from foreign HTML. Only text and the supported styles are read. Null when there is no <table>.
export function parseClipboardHtml(html: string): ClipBlock | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const table = doc.querySelector("table");
  if (!table) return null;
  const trs = [...table.querySelectorAll("tr")];
  if (!trs.length) return null;

  if (table.hasAttribute(SKYLINES_MARKER)) {
    const m = /^(\d+),(\d+)$/.exec(table.getAttribute("data-origin") ?? "");
    const rows = trs.map((tr) =>
      [...tr.children]
        .filter((td) => td.tagName === "TD" || td.tagName === "TH")
        .map((td): ClipCell => {
          let style: CellStyle | undefined;
          try {
            style = sanitizeStyle(JSON.parse(td.getAttribute("data-style") ?? "null"));
          } catch {
            style = undefined;
          }
          return { raw: td.getAttribute("data-raw") ?? cleanText(td.textContent ?? ""), style };
        }),
    );
    return {
      rows,
      styled: true,
      source: m ? { origin: { col: Number(m[1]), row: Number(m[2]) }, cut: table.hasAttribute("data-cut") } : undefined,
    };
  }

  const rules = parseClassRules([...doc.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n"));
  const rows: ClipCell[][] = [];
  const taken = new Set<string>();
  trs.forEach((tr, r) => {
    const row: ClipCell[] = (rows[r] ??= []);
    let c = 0;
    for (const td of tr.children) {
      if (td.tagName !== "TD" && td.tagName !== "TH") continue;
      while (taken.has(`${r},${c}`)) c++;
      const colspan = Math.min(100, Math.max(1, parseInt(td.getAttribute("colspan") ?? "1", 10) || 1));
      const rowspan = Math.min(1000, Math.max(1, parseInt(td.getAttribute("rowspan") ?? "1", 10) || 1));
      const decl: Record<string, string> = {};
      for (const cls of (td.getAttribute("class") ?? "").split(/\s+/)) Object.assign(decl, rules[cls]);
      Object.assign(decl, parseDeclarations(td.getAttribute("style") ?? ""));
      const style = styleFromDeclarations(decl);
      // Bold, italic and strike can also come from tags inside the cell.
      if (td.querySelector("b, strong")) style.bold = true;
      if (td.tagName === "TH" && !("font-weight" in decl)) style.bold = true;
      if (td.querySelector("i, em")) style.italic = true;
      if (td.querySelector("s, strike, del")) style.strike = true;
      const copy = td.cloneNode(true) as Element;
      copy.querySelectorAll("br").forEach((br) => br.replaceWith("\u0000"));
      const raw = cleanText(copy.textContent ?? "")
        .replace(/\s+/g, " ")
        .replace(/ ?\u0000 ?/g, "\n")
        .trim();
      row[c] = { raw, style: Object.keys(style).length ? style : undefined };
      for (let dr = 0; dr < rowspan; dr++) {
        for (let dc = 0; dc < colspan; dc++) {
          if (dr || dc) taken.add(`${r + dr},${c + dc}`);
        }
      }
      c += colspan;
    }
  });
  for (let r = 0; r < rows.length; r++) {
    rows[r] ??= [];
    for (let c = 0; c < rows[r].length; c++) rows[r][c] ??= { raw: "" };
  }
  return { rows, styled: true };
}

// Plain text as a block, for TSV pastes; parseTsv does the splitting.
export function blockFromTsv(lines: string[][]): ClipBlock {
  return { rows: lines.map((line) => line.map((raw) => ({ raw }))) };
}
