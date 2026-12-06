// Cell link and comment values. Imported by bare Node in scripts/, so: relative imports with a
// .ts extension, no "@/" aliases, erasable TypeScript only.

import { formatReference, parseReference, type Reference } from "../references/format.ts";

export type CellLinkTarget = { kind: "reference"; reference: Reference } | { kind: "web"; href: string };

const WEB_LINK = /^(https?:\/\/|mailto:)\S+$/i;
const BARE_HOST = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#]\S*)?$/i;

// The stored form of what the user typed: a skylines:// token, an http(s) or mailto URL, or
// null when it is neither. A bare domain such as example.com gets https://.
export function normalizeCellLink(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const reference = parseReference(text);
  if (reference) return formatReference(reference);
  if (WEB_LINK.test(text)) return text;
  if (BARE_HOST.test(text)) return `https://${text}`;
  return null;
}

export function cellLinkTarget(link: string | undefined): CellLinkTarget | null {
  if (!link) return null;
  const reference = parseReference(link);
  if (reference) return { kind: "reference", reference };
  return WEB_LINK.test(link) ? { kind: "web", href: link } : null;
}

// Empty or whitespace-only text means no comment.
export function normalizeComment(text: string): string | undefined {
  return text.trim() === "" ? undefined : text.trim();
}
