// The last copy made in this app. The right-click Paste can only read plain text from the OS
// clipboard, so when that text is what we copied it pastes the full block instead.

import type { ClipBlock } from "./clipboard.ts";

let last: { text: string; block: ClipBlock } | null = null;

export function rememberCopy(text: string, block: ClipBlock) {
  last = { text, block };
}

export function copyFor(text: string): ClipBlock | null {
  // The OS clipboard may turn newlines into CRLF.
  return last && last.text === text.replace(/\r\n/g, "\n") ? last.block : null;
}
