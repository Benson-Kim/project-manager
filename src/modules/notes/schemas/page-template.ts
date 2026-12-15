import { z } from "zod";
import { richTextSchema } from "@/lib/rich-text/schema";
import { stripRepeatedly } from "@/lib/rich-text/strip-tags";
import { rowVerSchema } from "@/modules/projects/schemas/project";
import { STARTER_KEYS } from "../notebook/templates";
import { PAGE_FONT_FAMILIES, PAGE_FONT_SIZES } from "./page-layout";

/**
 * Page templates a person saved (app.NotePageTemplate, ADR-0093). A template without a project is
 * personal; one with a project is shared with that project's members. The procs decide who may
 * write which; these schemas decide what may be sent at all, and every input is strict.
 */

export const PAGE_TEMPLATE_NAME_MAX = 120;
export const PAGE_TEMPLATE_DESCRIPTION_MAX = 300;
export const PAGE_TEMPLATE_TITLE_MAX = 200;
/** Leaves room for the filled-in values inside a page block (PAGE_BLOCK_HTML_MAX). */
export const PAGE_TEMPLATE_HTML_MAX = 100_000;
export const PAGE_TEMPLATES_PER_SCOPE = 100;

const idSchema = z.coerce.number().int().positive();
const nameSchema = z.string().trim().min(1).max(PAGE_TEMPLATE_NAME_MAX);

function optionalText(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => value || null);
}

/** A picture belongs to the page it was put on, so a template keeps none. */
export function withoutPictures(html: string): string {
  return stripRepeatedly(html, /<img\b[^<>]*>/gi);
}

/**
 * The template's body: sanitised on the server exactly as a page's text is (richTextSchema), then
 * without pictures. An empty body is allowed: a template may be only a title and a typeface.
 */
export const templateHtmlSchema = richTextSchema({ max: PAGE_TEMPLATE_HTML_MAX }).transform(
  (html) => withoutPictures(html ?? ""),
);

const templateFields = {
  name: nameSchema,
  description: optionalText(PAGE_TEMPLATE_DESCRIPTION_MAX),
  title: optionalText(PAGE_TEMPLATE_TITLE_MAX),
  fontFamily: z.enum(PAGE_FONT_FAMILIES),
  fontSize: z.enum(PAGE_FONT_SIZES),
  html: templateHtmlSchema,
};

export const createPageTemplateSchema = z.strictObject({
  ...templateFields,
  /** Null for a personal template. */
  projectId: idSchema.nullable(),
});
export type CreatePageTemplateValues = z.output<typeof createPageTemplateSchema>;
export type PageTemplateInput = z.input<typeof createPageTemplateSchema>;

export const updatePageTemplateSchema = z.strictObject({
  ...templateFields,
  notePageTemplateId: idSchema,
  rowVer: rowVerSchema,
});
export type UpdatePageTemplateValues = z.output<typeof updatePageTemplateSchema>;

export const pageTemplateRefSchema = z.strictObject({
  notePageTemplateId: idSchema,
  rowVer: rowVerSchema,
});
export type PageTemplateRef = z.output<typeof pageTemplateRefSchema>;

export const setStarterHiddenSchema = z.strictObject({
  starterKey: z.enum(STARTER_KEYS),
  hidden: z.boolean(),
});
export type SetStarterHiddenValues = z.output<typeof setStarterHiddenSchema>;

export const pageTemplateRowSchema = z.object({
  NotePageTemplateId: z.number().int(),
  Name: z.string(),
  Description: z.string().nullable(),
  Title: z.string().nullable(),
  FontFamily: z.enum(PAGE_FONT_FAMILIES).catch("font-sans"),
  FontSize: z.enum(PAGE_FONT_SIZES).catch("15px"),
  Html: z.string(),
  OwnerUserId: z.number().int(),
  ProjectId: z.number().int().nullable(),
  ProjectName: z.string().nullable(),
  /** The reader may change it: their own personal template, or a shared one on a project they manage. */
  CanEdit: z.boolean(),
  UpdatedAtUtc: z.date(),
  RowVer: rowVerSchema,
});
export type PageTemplateRow = z.infer<typeof pageTemplateRowSchema>;

/** What a save answers: the template and its new version, when the reader can still see it. */
export const savedPageTemplateSchema = z.object({
  NotePageTemplateId: z.number().int(),
  RowVer: rowVerSchema.optional(),
});
export type SavedPageTemplate = z.infer<typeof savedPageTemplateSchema>;

/** The reader's saved templates for one page, and the starters they took out of their menu. */
export interface PageTemplateLibraryData {
  templates: PageTemplateRow[];
  hiddenStarters: string[];
}
