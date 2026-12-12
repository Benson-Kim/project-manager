import { z } from "zod";
import { rowVerSchema } from "@/modules/projects/schemas/project";
import { minutesLayoutSchema } from "./print-layout";

/**
 * Saved print templates (app.MinutesPrintTemplate) and a meeting's own arrangement
 * (app.Meeting.PrintLayoutJson). A template without a project is personal; one with a project is
 * shared with that project's members. The procs decide who may write which.
 */

export const TEMPLATE_NAME_MAX = 120;

const idSchema = z.coerce.number().int().positive();
const templateNameSchema = z.string().trim().min(1).max(TEMPLATE_NAME_MAX);

export const printTemplateRowSchema = z.object({
  MinutesPrintTemplateId: z.number().int(),
  Name: z.string(),
  OwnerUserId: z.number().int(),
  ProjectId: z.number().int().nullable(),
  LayoutJson: z.string(),
  IsDefault: z.boolean(),
  /** The reader may change it: their own personal template, or a shared one on a project they manage. */
  CanEdit: z.boolean(),
  RowVer: rowVerSchema,
});
export type PrintTemplateRow = z.infer<typeof printTemplateRowSchema>;

export const savedPrintTemplateSchema = z.object({
  MinutesPrintTemplateId: z.number().int(),
  RowVer: rowVerSchema.optional(),
});
export type SavedPrintTemplate = z.infer<typeof savedPrintTemplateSchema>;

/** What a layout save answers: the meeting's new version, when the proc reports one. */
export const savedPrintLayoutSchema = z.object({ RowVer: rowVerSchema.optional() });
export type SavedPrintLayout = z.infer<typeof savedPrintLayoutSchema>;

/** A meeting's own layout; null gives the meeting back to the default template. */
export const setPrintLayoutSchema = z.strictObject({
  meetingId: idSchema,
  layout: minutesLayoutSchema.nullable(),
  rowVer: rowVerSchema,
});
export type SetPrintLayoutValues = z.infer<typeof setPrintLayoutSchema>;

export const createPrintTemplateSchema = z.strictObject({
  name: templateNameSchema,
  /** Null for a personal template. */
  projectId: idSchema.nullable(),
  layout: minutesLayoutSchema,
});
export type CreatePrintTemplateValues = z.infer<typeof createPrintTemplateSchema>;

export const updatePrintTemplateSchema = z.strictObject({
  minutesPrintTemplateId: idSchema,
  name: templateNameSchema,
  layout: minutesLayoutSchema,
  rowVer: rowVerSchema,
});
export type UpdatePrintTemplateValues = z.infer<typeof updatePrintTemplateSchema>;

export const printTemplateRefSchema = z.strictObject({
  minutesPrintTemplateId: idSchema,
  rowVer: rowVerSchema,
});
export type PrintTemplateRef = z.infer<typeof printTemplateRefSchema>;
