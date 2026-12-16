import { z } from "zod";

/**
 * A passage: the words a link was made from (ADR-0074 §3.6), so following the link lands on
 * them, not only on their page. It keeps the words, and a few either side to tell one place from
 * another where the same words appear twice. Pages are matched with every space taken out, so a
 * line that wraps differently, or a selection running across two paragraphs, still matches.
 */
export const MAX_PASSAGE_LEN = 300;
export const PASSAGE_CONTEXT_LEN = 32;
/** How far apart the words either side may be when the passage itself was rewritten. */
const MAX_REWRITTEN_SPAN = 2000;

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;
const HTML_TAG = /<[a-z!/]/i;

/** The words as shown on a sticky: runs of space, and line breaks, become one space. */
export function passageText(raw: string): string {
  return raw.replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim();
}

/** The form pages are matched in: no spaces at all. */
export function withoutSpace(raw: string): string {
  return raw.replace(/\s+/g, "");
}

export const passageSchema = z.object({
  exact: z
    .string()
    .transform(passageText)
    .refine((s) => s.length >= 1 && s.length <= MAX_PASSAGE_LEN, {
      message: `Choose a passage of ${MAX_PASSAGE_LEN} characters or fewer`,
    })
    .refine((s) => !HTML_TAG.test(s), { message: "HTML is not allowed" }),
  prefix: z.string().transform(withoutSpace).pipe(z.string().max(PASSAGE_CONTEXT_LEN)),
  suffix: z.string().transform(withoutSpace).pipe(z.string().max(PASSAGE_CONTEXT_LEN)),
});

export type Passage = z.output<typeof passageSchema>;

/**
 * The passage between `start` and `end` of a page's spaceless text, `shown` being the words as
 * the person selected them. Longer selections keep their first MAX_PASSAGE_LEN characters, still
 * enough to find them. Null when nothing but space was selected.
 */
export function passageAt(page: string, start: number, end: number, shown: string): Passage | null {
  const exact = passageText(shown).slice(0, MAX_PASSAGE_LEN).trim();
  if (!exact || end <= start) return null;
  const kept = withoutSpace(exact).length;
  return {
    exact,
    prefix: page.slice(Math.max(0, start - PASSAGE_CONTEXT_LEN), start),
    suffix: page.slice(start + kept, start + kept + PASSAGE_CONTEXT_LEN),
  };
}

function sharedTail(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function sharedHead(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

const MAX_CANDIDATES = 500;

/**
 * Where a passage is on a page's spaceless text now, as [start, end), or null when it is gone.
 * Among several places with the same words, the one whose surroundings match best wins. When the
 * words themselves were rewritten, the span between the unchanged words either side is taken.
 */
export function findPassage(page: string, passage: Passage): { start: number; end: number } | null {
  const needle = withoutSpace(passage.exact);
  if (!needle) return null;
  let best: { start: number; score: number } | null = null;
  for (
    let at = page.indexOf(needle), seen = 0;
    at !== -1 && seen < MAX_CANDIDATES;
    at = page.indexOf(needle, at + 1), seen++
  ) {
    const score =
      sharedTail(page.slice(Math.max(0, at - passage.prefix.length), at), passage.prefix) +
      sharedHead(page.slice(at + needle.length), passage.suffix);
    if (!best || score > best.score) best = { start: at, score };
  }
  if (best) return { start: best.start, end: best.start + needle.length };

  if (passage.prefix.length < 8 || passage.suffix.length < 8) return null;
  const before = page.indexOf(passage.prefix);
  if (before === -1) return null;
  const start = before + passage.prefix.length;
  const after = page.indexOf(passage.suffix, start);
  if (after === -1 || after - start > MAX_REWRITTEN_SPAN || after === start) return null;
  return { start, end: after };
}

/**
 * Which of several spaceless pages a passage is on: the one whose words around it match best, as
 * the same words can be on more than one. Null when it is on none of them.
 */
export function pageOfPassage(pages: readonly string[], passage: Passage): number | null {
  let best: { page: number; score: number } | null = null;
  pages.forEach((page, at) => {
    const found = findPassage(page, passage);
    if (!found) return;
    const score =
      sharedTail(page.slice(0, found.start), passage.prefix) +
      sharedHead(page.slice(found.end), passage.suffix);
    if (!best || score > best.score) best = { page: at, score };
  });
  return (best as { page: number } | null)?.page ?? null;
}

/** Two passages are the same place when they hold the same words. */
export function samePassage(
  a: { exact: string } | null | undefined,
  b: { exact: string } | null | undefined,
): boolean {
  return (a?.exact ?? null) === (b?.exact ?? null);
}
