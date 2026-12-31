import { z } from "zod";

/**
 * Lessons (app.Lesson, migration 120) — zod contracts for the governance module. The row schemas
 * mirror the SELECT shape of their procs exactly; the input schemas are the single validation
 * source shared by the view and the actions.
 *
 * The portfolio row is the cross-project library: it carries the project's name and leaves out
 * the register entry's description, because usp_Lesson_ListPortfolio does not join the register.
 */

export const LESSON_AUDIENCES = ["Project", "User", "Supplier", "Corporate", "Programme"] as const;

export type LessonAudience = (typeof LESSON_AUDIENCES)[number];

export const LESSON_POLARITIES = ["Positive", "Negative"] as const;

export type LessonPolarity = (typeof LESSON_POLARITIES)[number];

export const LESSON_ACTION_STATUSES = ["Open", "In Progress", "Embedded", "Closed"] as const;

export type LessonActionStatus = (typeof LESSON_ACTION_STATUSES)[number];

export const LOGGED_BY_MAX = 255;
export const ACTION_OWNER_MAX = 255;

export const lessonAudienceSchema = z.enum(LESSON_AUDIENCES);
export const lessonPolaritySchema = z.enum(LESSON_POLARITIES);
export const lessonActionStatusSchema = z.enum(LESSON_ACTION_STATUSES);

/** The sort keys usp_Lesson_List accepts, in its whitelist order. */
export const LESSON_SORT = [
  "DateLogged",
  "LoggedBy",
  "Audience",
  "Polarity",
  "ActionStatus",
] as const;

const id = z.coerce.number().int().positive();
const rowVer = z.coerce.number().int().nonnegative();

const optionalId = z.coerce
  .number()
  .int()
  .positive()
  .nullish()
  .transform((value) => value ?? null);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value == null || value === "" ? null : value));

const optionalLongText = z
  .string()
  .nullish()
  .transform((value) => (value == null || value.trim() === "" ? null : value));

/** SQL Server hands a BIT back as a boolean; a driver that hands back 0 or 1 reads the same. */
const bit = z.union([z.boolean(), z.number().int()]).transform((value) => Boolean(value));

const lessonColumns = {
  LessonId: z.number().int(),
  ProjectId: z.number().int(),
  StageId: z.number().int().nullable(),
  StageName: z.string().nullable(),
  DateLogged: z.coerce.date(),
  LoggedBy: z.string(),
  Audience: lessonAudienceSchema,
  Polarity: lessonPolaritySchema,
  EventText: z.string(),
  EffectText: z.string().nullable(),
  CausesTrigger: z.string().nullable(),
  EarlyWarnings: z.string().nullable(),
  IdentifiedAsRisk: bit,
  RiskIssueId: z.number().int().nullable(),
  Recommendations: z.string(),
  ActionOwner: z.string().nullable(),
  ActionOwnerPersonId: z.number().int().nullish(),
  LoggedByPersonId: z.number().int().nullish(),
  ActionStatus: lessonActionStatusSchema,
  RowVer: rowVer,
};

const lessonFromColumns = (row: {
  LessonId: number;
  ProjectId: number;
  StageId: number | null;
  StageName: string | null;
  DateLogged: Date;
  LoggedBy: string;
  Audience: LessonAudience;
  Polarity: LessonPolarity;
  EventText: string;
  EffectText: string | null;
  CausesTrigger: string | null;
  EarlyWarnings: string | null;
  IdentifiedAsRisk: boolean;
  RiskIssueId: number | null;
  Recommendations: string;
  ActionOwner: string | null;
  ActionOwnerPersonId?: number | null;
  LoggedByPersonId?: number | null;
  ActionStatus: LessonActionStatus;
  RowVer: number;
}) => ({
  lessonId: row.LessonId,
  projectId: row.ProjectId,
  stageId: row.StageId,
  stageName: row.StageName === "" ? null : row.StageName,
  dateLogged: row.DateLogged,
  loggedBy: row.LoggedBy,
  audience: row.Audience,
  polarity: row.Polarity,
  eventText: row.EventText,
  effectText: row.EffectText,
  causesTrigger: row.CausesTrigger,
  earlyWarnings: row.EarlyWarnings,
  identifiedAsRisk: row.IdentifiedAsRisk,
  riskIssueId: row.RiskIssueId,
  recommendations: row.Recommendations,
  actionOwner: row.ActionOwner === "" ? null : row.ActionOwner,
  actionStatus: row.ActionStatus,
  actionOwnerPersonId: row.ActionOwnerPersonId ?? null,
  loggedByPersonId: row.LoggedByPersonId ?? null,
  rowVer: row.RowVer,
});

/** One row of usp_Lesson_{List,Create,Update}. */
export const lessonRowSchema = z
  .object({
    ...lessonColumns,
    RiskIssueDescription: z.string().nullable(),
  })
  .transform((row) => ({
    ...lessonFromColumns(row),
    riskIssueDescription: row.RiskIssueDescription === "" ? null : row.RiskIssueDescription,
  }));

export type Lesson = z.infer<typeof lessonRowSchema>;

/** One row of usp_Lesson_ListPortfolio: the cross-project library, newest first. */
export const portfolioLessonRowSchema = z
  .object({
    ...lessonColumns,
    ProjectName: z.string(),
  })
  .transform((row) => ({
    ...lessonFromColumns(row),
    projectName: row.ProjectName,
  }));

export type PortfolioLesson = z.infer<typeof portfolioLessonRowSchema>;

const lessonFields = {
  dateLogged: z.coerce.date(),
  loggedBy: z.string().trim().min(1).max(LOGGED_BY_MAX),
  eventText: z.string().trim().min(1),
  recommendations: z.string().trim().min(1),
  stageId: optionalId,
  audience: lessonAudienceSchema,
  polarity: lessonPolaritySchema,
  effectText: optionalLongText,
  causesTrigger: optionalLongText,
  earlyWarnings: optionalLongText,
  identifiedAsRisk: z.coerce.boolean(),
  riskIssueId: optionalId,
  actionOwner: optionalText(ACTION_OWNER_MAX),
  actionOwnerPersonId: optionalId,
  loggedByPersonId: optionalId,
  actionStatus: lessonActionStatusSchema,
};

export const createLessonInput = z.object({ projectId: id, ...lessonFields });

export type CreateLessonInput = z.input<typeof createLessonInput>;
export type CreateLessonParsed = z.infer<typeof createLessonInput>;

export const updateLessonInput = z.object({ lessonId: id, rowVer, ...lessonFields });

export type UpdateLessonInput = z.input<typeof updateLessonInput>;
export type UpdateLessonParsed = z.infer<typeof updateLessonInput>;

export const deleteLessonInput = z.object({ lessonId: id, rowVer });

export type DeleteLessonParsed = z.infer<typeof deleteLessonInput>;
