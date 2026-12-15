import { formatDate } from "@/lib/format";
import { messages } from "@/lib/messages";
import { resolvePlaceholders } from "@/lib/rich-text/placeholders";
import { NOTE_TITLE_MAX } from "../schemas/note";

const M = messages.pageTemplates;

/**
 * The placeholders a page template may hold (ADR-0093), in the order the picker offers them. This
 * is the one list: the picker, the editor's highlighting, the preview and the filling-in all read
 * it, so a new placeholder is one entry here plus where its value comes from on the page.
 */
export const PAGE_PLACEHOLDERS = [
  { name: "today", label: M.placeholderToday, sample: null },
  { name: "projectName", label: M.placeholderProjectName, sample: M.sampleProjectName },
  { name: "notebookName", label: M.placeholderNotebookName, sample: M.sampleNotebookName },
  { name: "sectionName", label: M.placeholderSectionName, sample: M.sampleSectionName },
  { name: "author", label: M.placeholderAuthor, sample: M.sampleAuthor },
  { name: "pageTitle", label: M.placeholderPageTitle, sample: M.samplePageTitle },
] as const;

export type PagePlaceholderName = (typeof PAGE_PLACEHOLDERS)[number]["name"];

export const PAGE_PLACEHOLDER_NAMES: readonly PagePlaceholderName[] = PAGE_PLACEHOLDERS.map(
  (p) => p.name,
);

/**
 * What the page knows when a template is used: the viewer's day (YYYY-MM-DD), and the names around
 * the page. A name the page does not have (a notebook with no project) is null and fills in empty.
 * `pageTitle` is the page's current title, which a template with no title of its own keeps.
 */
export type PagePlaceholderContext = Record<PagePlaceholderName, string | null>;

function valuesOf(context: PagePlaceholderContext): Record<string, string> {
  const values: Record<string, string> = {};
  for (const name of PAGE_PLACEHOLDER_NAMES) values[name] = context[name] ?? "";
  values.today = formatDate(context.today);
  return values;
}

export interface FilledTemplate {
  /** Null when the template keeps the page's own title. */
  title: string | null;
  html: string;
}

/**
 * Fills a template in for one page. The title is filled in first, as text; the body then sees the
 * page title the page will carry, and every value it takes in is HTML-escaped. A token of a name
 * not in the list stays exactly as typed.
 */
export function fillTemplate(
  template: { title: string | null; html: string },
  context: PagePlaceholderContext,
): FilledTemplate {
  const values = valuesOf(context);
  const title =
    template.title === null
      ? null
      : resolvePlaceholders(template.title, values, "text").trim().slice(0, NOTE_TITLE_MAX);
  const html = resolvePlaceholders(
    template.html,
    { ...values, pageTitle: title ?? values.pageTitle ?? "" },
    "html",
  );
  return { title, html };
}

/** The page's own values where it has them, and a sample in place of each one it does not. */
export function sampleContext(context: Partial<PagePlaceholderContext> & { today: string }) {
  const filled = {} as PagePlaceholderContext;
  for (const { name, sample } of PAGE_PLACEHOLDERS) filled[name] = context[name] || sample;
  return filled;
}
