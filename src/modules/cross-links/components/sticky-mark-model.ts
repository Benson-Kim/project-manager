export const INLINE_MARK_LIMIT = 4;
const MARKS_SHOWN_WHEN_GROUPED = 3;

export function splitMarks<T>(marks: readonly T[]): { shown: T[]; hidden: T[] } {
  if (marks.length <= INLINE_MARK_LIMIT) return { shown: [...marks], hidden: [] };
  return {
    shown: marks.slice(0, MARKS_SHOWN_WHEN_GROUPED),
    hidden: marks.slice(MARKS_SHOWN_WHEN_GROUPED),
  };
}

export interface StickyMarkNameParts {
  note?: string | null;
  title?: string | null;
  target?: string | null;
}

export function stickyMarkName(parts: StickyMarkNameParts, fallback: string): string {
  for (const part of [parts.note, parts.title, parts.target]) {
    const text = part?.trim();
    if (text) return text;
  }
  return fallback;
}
