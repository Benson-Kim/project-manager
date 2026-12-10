import {
  hasInvisiblePathChars,
  isAllowedLinkHref,
  isAllowedLocalPath,
} from "@/lib/rich-text/links";

export type StickyTextPart =
  | { kind: "text"; value: string }
  | { kind: "path"; value: string }
  | { kind: "url"; value: string };

/**
 * What a sticky note's words are made of. A line that is nothing but a folder path or an address
 * is a link to follow; everything else stays the words the person typed. A line is the unit
 * because a Windows path may hold spaces, so there is no way to tell where one ends mid-sentence.
 */
export function stickyTextParts(text: string): StickyTextPart[] {
  const parts: StickyTextPart[] = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    // Reject BiDi / invisible / exotic Unicode whitespace on the raw line before .trim() strips edges.
    const kind = hasInvisiblePathChars(line) ? null : linkKind(trimmed);
    if (kind === null) {
      parts.push({ kind: "text", value: line });
    } else {
      const before = line.slice(0, line.indexOf(trimmed));
      if (before) parts.push({ kind: "text", value: before });
      parts.push({ kind, value: trimmed });
      const after = line.slice(line.indexOf(trimmed) + trimmed.length);
      if (after) parts.push({ kind: "text", value: after });
    }
    if (index < lines.length - 1) parts.push({ kind: "text", value: "\n" });
  });
  return parts;
}

const URL_CONTROL = /[\u0000-\u0020\u007f-\u009f]/;

function linkKind(line: string): "path" | "url" | null {
  if (line === "") return null;
  if (isAllowedLocalPath(line)) return "path";
  if (/^(https?:\/\/|mailto:)/i.test(line) && !URL_CONTROL.test(line) && isAllowedLinkHref(line)) {
    if (/^mailto:/i.test(line)) {
      return line.slice("mailto:".length).trim().length > 0 ? "url" : null;
    }
    try {
      const parsed = new URL(line);
      return parsed.hostname.length > 0 && !parsed.username && !parsed.password ? "url" : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Whether anything in the words is a link, so a reader can be told the note holds one. */
export function stickyHasLink(text: string): boolean {
  return stickyTextParts(text).some((part) => part.kind !== "text");
}
