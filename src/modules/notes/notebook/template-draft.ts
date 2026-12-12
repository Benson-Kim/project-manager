import { messages } from "@/lib/messages";
import {
  PAGE_TEMPLATE_NAME_MAX,
  PAGE_TEMPLATE_TITLE_MAX,
  type PageTemplateInput,
  type PageTemplateRow,
} from "../schemas/page-template";
import { layoutToHtml, type PageLayout } from "../schemas/page-layout";
import type { TemplateEntry } from "./template-library";

const M = messages.pageTemplates;

/**
 * A template being written (ADR-0093): a new one, a copy of any template or starter, the page the
 * person is on, or one of their own to change. `id` and `rowVer` are set only when changing a
 * saved template; `shared` is chosen when it is first saved and never changes after.
 */
export interface TemplateDraft {
  id: number | null;
  rowVer: number | null;
  shared: boolean;
  name: string;
  description: string;
  title: string;
  fontFamily: PageTemplateInput["fontFamily"];
  fontSize: PageTemplateInput["fontSize"];
  html: string;
}

export function blankDraft(): TemplateDraft {
  return {
    id: null,
    rowVer: null,
    shared: false,
    name: "",
    description: "",
    title: "",
    fontFamily: "font-sans",
    fontSize: "15px",
    html: "<p></p>",
  };
}

export function copyName(name: string): string {
  return M.copyName(name).slice(0, PAGE_TEMPLATE_NAME_MAX);
}

/** A newer version than the row's, when this window saved it and the page has not caught up. */
function latestRowVer(row: PageTemplateRow, written: Readonly<Record<number, number>>): number {
  return Math.max(row.RowVer, written[row.NotePageTemplateId] ?? 0);
}

/** The draft for changing a saved template, or for a personal copy of any template or starter. */
export function draftFromEntry(
  entry: TemplateEntry,
  mode: "edit" | "duplicate",
  written: Readonly<Record<number, number>> = {},
): TemplateDraft {
  const { template, row } = entry;
  const editing = mode === "edit" && row !== null;
  return {
    id: editing ? row.NotePageTemplateId : null,
    rowVer: editing ? latestRowVer(row, written) : null,
    shared: editing ? row.ProjectId !== null : false,
    name: editing ? template.name : copyName(template.name),
    description: template.description,
    title: template.title ?? "",
    fontFamily: template.fontFamily,
    fontSize: template.fontSize,
    html: template.html,
  };
}

/** "Save page as template": the page's title, typeface, size and writing, without its pictures. */
export function draftFromPage(page: { title: string; layout: PageLayout }): TemplateDraft {
  return {
    ...blankDraft(),
    name: page.title.trim().slice(0, PAGE_TEMPLATE_NAME_MAX),
    title: page.title.trim().slice(0, PAGE_TEMPLATE_TITLE_MAX),
    fontFamily: page.layout.fontFamily,
    fontSize: page.layout.fontSize,
    html: layoutToHtml(page.layout) || "<p></p>",
  };
}

/** The fields every save sends; the scope is chosen once, when a template is first saved. */
export function draftFields(draft: TemplateDraft): Omit<PageTemplateInput, "projectId"> {
  return {
    name: draft.name,
    description: draft.description,
    title: draft.title,
    fontFamily: draft.fontFamily,
    fontSize: draft.fontSize,
    html: draft.html,
  };
}

/** A new template: shared with the page's project only when the person chose to share it. */
export function draftInput(draft: TemplateDraft, projectId: number | null): PageTemplateInput {
  return { ...draftFields(draft), projectId: draft.shared ? projectId : null };
}
