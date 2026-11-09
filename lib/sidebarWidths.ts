// Per-device UI state in localStorage, deliberately not synced.

const STORAGE_KEY = "skylines:sidebarWidths";

export interface SidebarWidths {
  note: number;
  page: number;
}

export const DEFAULT_SIDEBAR_WIDTHS: SidebarWidths = { note: 240, page: 208 };

export const SIDEBAR_LIMITS = {
  note: { min: 180, max: 480 },
  page: { min: 140, max: 360 },
} as const;

export const MIN_MAIN_WIDTH = 400;

export type SidebarKind = keyof SidebarWidths;

/** Clamps to the sidebar's own limits, then to what leaves the main column `MIN_MAIN_WIDTH` given the other sidebar. */
export function clampSidebarWidth(kind: SidebarKind, width: number, otherWidth: number): number {
  const { min, max } = SIDEBAR_LIMITS[kind];
  const available = typeof window === "undefined" ? max : window.innerWidth - MIN_MAIN_WIDTH - otherWidth;
  return Math.round(Math.max(min, Math.min(max, available, width)));
}

function isValidWidth(kind: SidebarKind, value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= SIDEBAR_LIMITS[kind].min &&
    value <= SIDEBAR_LIMITS[kind].max
  );
}

/** Falls back to the default for any missing or invalid field. Never throws. */
export function getSidebarWidths(): SidebarWidths {
  if (typeof window === "undefined") return DEFAULT_SIDEBAR_WIDTHS;

  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return DEFAULT_SIDEBAR_WIDTHS;
  }
  if (!raw) return DEFAULT_SIDEBAR_WIDTHS;

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return DEFAULT_SIDEBAR_WIDTHS;
    return {
      note: isValidWidth("note", parsed.note) ? parsed.note : DEFAULT_SIDEBAR_WIDTHS.note,
      page: isValidWidth("page", parsed.page) ? parsed.page : DEFAULT_SIDEBAR_WIDTHS.page,
    };
  } catch {
    return DEFAULT_SIDEBAR_WIDTHS;
  }
}

/** Updates one sidebar's width, keeping the other. Best-effort. */
export function setSidebarWidth(kind: SidebarKind, width: number): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...getSidebarWidths(), [kind]: width }));
  } catch {
    // localStorage unavailable/full/disabled - nothing meaningful to do.
  }
}
