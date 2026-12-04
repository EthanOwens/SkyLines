// Remembers where the last table copy or cut came from, so a paste of that same text can shift
// its formulas. Text from anywhere else matches nothing and pastes unchanged.

import type { Pos } from "./grid.ts";

type ClipSource = { text: string; origin: Pos; cut: boolean };

let last: ClipSource | null = null;

export function rememberClipSource(text: string, origin: Pos, cut: boolean) {
  last = { text, origin, cut };
}

// The source of `text` when it is the last thing copied from a table, else null.
export function clipSourceFor(text: string): { origin: Pos; cut: boolean } | null {
  // The OS clipboard may turn newlines into CRLF.
  return last && last.text === text.replace(/\r\n/g, "\n") ? last : null;
}

export function forgetClipSource() {
  last = null;
}
