// Display-only number and date formatting; stored cell values stay raw. Imported by bare Node in
// scripts/, so: relative imports with a .ts extension, no "@/" aliases, erasable TypeScript only.

import type { CellStyle } from "./styles.ts";

export const NUMBER_FORMATS = [
  { id: "general", label: "General" },
  { id: "number", label: "Number" },
  { id: "currency", label: "Currency" },
  { id: "percent", label: "Percent" },
  { id: "date-iso", label: "Date 2026-12-02" },
  { id: "date-mdy", label: "Date 12/02/2026" },
  { id: "date-dmy", label: "Date 02/12/2026" },
  { id: "date-long", label: "Date Dec 2, 2026" },
] as const;

export const DEFAULT_NUMBER_FORMAT = "general";
const MAX_DECIMALS = 10;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;

function numericValue(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

function isoParts(text: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(y, m - 1, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d ? { y, m, d } : null;
}

function formatDate(text: string, fmt: string): string | null {
  let parts = isoParts(text);
  if (!parts) {
    const serial = numericValue(text);
    if (serial === null || serial < 0 || serial > 2_958_465) return null;
    const date = new Date(EXCEL_EPOCH_MS + Math.floor(serial) * DAY_MS);
    parts = { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
  }
  const mm = String(parts.m).padStart(2, "0");
  const dd = String(parts.d).padStart(2, "0");
  const yyyy = String(parts.y).padStart(4, "0");
  switch (fmt) {
    case "date-iso":
      return `${yyyy}-${mm}-${dd}`;
    case "date-mdy":
      return `${mm}/${dd}/${yyyy}`;
    case "date-dmy":
      return `${dd}/${mm}/${yyyy}`;
    default:
      return `${MONTHS[parts.m - 1]} ${parts.d}, ${yyyy}`;
  }
}

function groupedFixed(n: number, decimals: number): string {
  const [whole, fraction] = Math.abs(n).toFixed(decimals).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? `${grouped}.${fraction}` : grouped;
}

export function defaultDecimals(fmt: string | undefined): number {
  return fmt === "percent" ? 0 : 2;
}

// Applies the style's number format to a displayed value (raw text or a formula result).
export function formatCellValue(display: string, style: CellStyle | undefined): string {
  const fmt = style?.numFmt ?? DEFAULT_NUMBER_FORMAT;
  if (fmt === DEFAULT_NUMBER_FORMAT) return display;
  if (fmt.startsWith("date-")) return formatDate(display, fmt) ?? display;
  const n = numericValue(display);
  if (n === null) return display;
  const decimals = style?.decimals ?? defaultDecimals(fmt);
  if (fmt === "percent") {
    const pct = parseFloat((n * 100).toPrecision(12));
    return `${pct.toFixed(decimals)}%`;
  }
  const sign = n < 0 && Number(Math.abs(n).toFixed(decimals)) !== 0 ? "-" : "";
  if (fmt === "currency") return `${sign}$${groupedFixed(n, decimals)}`;
  if (fmt === "number") return `${sign}${groupedFixed(n, decimals)}`;
  return display;
}

// The style patch for the increase/decrease decimals buttons. General cells start from the
// decimals they currently show and become Number cells.
export function decimalsPatch(style: CellStyle | undefined, display: string, delta: 1 | -1) {
  const fmt = style?.numFmt ?? DEFAULT_NUMBER_FORMAT;
  if (fmt.startsWith("date-")) return null;
  let current: number;
  if (fmt === DEFAULT_NUMBER_FORMAT) {
    if (numericValue(display) === null) return null;
    current = display.split(".")[1]?.length ?? 0;
  } else {
    current = style?.decimals ?? defaultDecimals(fmt);
  }
  const next = Math.max(0, Math.min(MAX_DECIMALS, current + delta));
  return { numFmt: fmt === DEFAULT_NUMBER_FORMAT ? "number" : fmt, decimals: next };
}
