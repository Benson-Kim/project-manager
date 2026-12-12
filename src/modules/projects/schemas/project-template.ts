import { z } from "zod";
import { isCalendarDay } from "@/lib/day-input";
import { messages } from "@/lib/messages";
import { rowVerSchema, type ProjectListRow } from "./project";

/**
 * Project templates and "New from template" (dbo.usp_Project_SetTemplate, dbo.usp_Project_Clone).
 * A template is an ordinary project with a flag; a new project can start from any project the
 * actor can read, and the templates are only offered first.
 */

/** What a clone may copy besides the charter: the keys usp_Project_Clone accepts in @IncludeJson. */
export const CLONE_INCLUDE_KEYS = [
  "objectives",
  "deliverables",
  "requirements",
  "financials",
  "boards",
  "checklists",
  "customColumns",
  "risks",
] as const;

export type CloneIncludeKey = (typeof CLONE_INCLUDE_KEYS)[number];

const included = z.boolean().default(false);

/** The one include contract: every key optional and false unless asked for, nothing else allowed. */
export const cloneIncludeSchema = z
  .object({
    objectives: included,
    deliverables: included,
    requirements: included,
    financials: included,
    boards: included,
    checklists: included,
    customColumns: included,
    risks: included,
  })
  .strict();

export type CloneInclude = z.output<typeof cloneIncludeSchema>;

/** @IncludeJson: every key, in contract order, as true or false. */
export function cloneIncludeJson(include: z.input<typeof cloneIncludeSchema>): string {
  const parsed = cloneIncludeSchema.parse(include);
  return JSON.stringify(Object.fromEntries(CLONE_INCLUDE_KEYS.map((key) => [key, parsed[key]])));
}

const T = messages.projectTemplates;

export const cloneProjectInput = z
  .object({
    sourceProjectId: z.number({ error: T.sourceRequired }).int().positive(T.sourceRequired),
    name: z.string().trim().min(1, messages.projects.nameRequired).max(255),
    startDate: z.string().refine(isCalendarDay, T.startDateRequired),
    include: cloneIncludeSchema,
  })
  .strict();

export type CloneProjectInput = z.input<typeof cloneProjectInput>;

/** The form's field name for one include checkbox. */
export const includeField = (key: CloneIncludeKey) => `include.${key}`;

/** The form's flat FormData strings, shaped into the action's input (a checkbox sends "on"). */
export const cloneProjectFormSchema = z.preprocess((raw) => {
  const record = z.record(z.string(), z.unknown()).safeParse(raw);
  if (!record.success) return raw;
  const values = record.data;
  const source = typeof values.sourceProjectId === "string" ? values.sourceProjectId : "";
  return {
    sourceProjectId: source === "" ? undefined : Number(source),
    name: values.name,
    startDate: values.startDate,
    include: Object.fromEntries(
      CLONE_INCLUDE_KEYS.map((key) => [key, values[includeField(key)] === "on"]),
    ),
  };
}, cloneProjectInput);

export const clonedProjectRowSchema = z.object({ NewProjectId: z.number().int().positive() });

export type ClonedProjectRow = z.infer<typeof clonedProjectRowSchema>;

export const setProjectTemplateInput = z
  .object({
    projectId: z.number().int().positive(),
    isTemplate: z.boolean(),
    rowVer: rowVerSchema,
  })
  .strict();

export type SetProjectTemplateInput = z.input<typeof setProjectTemplateInput>;

export const projectTemplateRowSchema = z.object({
  ProjectId: z.number().int(),
  IsTemplate: z.boolean(),
  UpdatedAtUtc: z.date().nullable(),
  RowVer: rowVerSchema,
});

export type ProjectTemplateRow = z.infer<typeof projectTemplateRowSchema>;

/** A project a new one can start from. */
export interface CloneSource {
  id: number;
  name: string;
  isTemplate: boolean;
}

/** Every readable project, templates first, each group in the list's own (name) order. */
export function cloneSources(rows: readonly ProjectListRow[]): CloneSource[] {
  const sources = rows.map((row) => ({
    id: row.ProjectId,
    name: row.ProjectName,
    isTemplate: row.IsTemplate === true,
  }));
  return [...sources.filter((s) => s.isTemplate), ...sources.filter((s) => !s.isTemplate)];
}
