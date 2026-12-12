import { z } from "zod";
import { DOCUMENT_NUMBER_MAX, longestDocumentNumber } from "../domain/doc-number";

/**
 * Governance settings (app.GovernanceSettings, migration 116) — zod contracts for the governance
 * module. Row schemas mirror the SELECT shape of usp_GovernanceSettings_Get exactly; input schemas
 * are the single validation source shared by the form and the server action.
 *
 * The defaults here carry no organisation's house style: an empty prefix and an empty link base
 * are ordinary values, and a document simply leaves that part out.
 */

/** What a project runs under: the product as it always was, or the PRINCE2 surfaces as well. */
export const GOVERNANCE_MODES = ["Standard", "PRINCE2"] as const;

export type GovernanceMode = (typeof GOVERNANCE_MODES)[number];

export const governanceModeSchema = z.enum(GOVERNANCE_MODES);

/**
 * A project row's mode, as the project procs return it. A row read before migration 116, or by a
 * proc that does not select the column, counts as Standard: the extra surfaces stay hidden rather
 * than a missing column becoming an error.
 */
export const projectGovernanceModeColumn = z.preprocess(
  (value) => value ?? "Standard",
  governanceModeSchema,
);

export const DOCUMENT_PREFIX_MAX = 32;
export const DOCUMENT_PATTERN_MAX = 120;
export const DOCUMENT_LINK_BASE_MAX = 500;
export const FOOTER_NOTICE_MAX = 500;
export const PROJECT_CODE_MAX = 32;

/** The placeholder every numbering pattern must keep, so two documents cannot share a number. */
export const SEQUENCE_TOKEN = "{SEQ}";

export interface GovernanceSettings {
  defaultGovernanceMode: GovernanceMode;
  documentPrefix: string;
  documentNumberPattern: string;
  documentLinkBase: string;
  reportFooterNotice: string;
  includeOverviewAdviceByDefault: boolean;
  rowVer: number;
}

/** One row of usp_GovernanceSettings_Get. */
export const governanceSettingsRowSchema = z
  .object({
    DefaultGovernanceMode: governanceModeSchema,
    DocumentPrefix: z.string(),
    DocumentNumberPattern: z.string(),
    DocumentLinkBase: z.string(),
    ReportFooterNotice: z.string(),
    IncludeOverviewAdviceByDefault: z.boolean(),
    RowVer: z.coerce.number().int().nonnegative(),
  })
  .transform((row): GovernanceSettings => ({
    defaultGovernanceMode: row.DefaultGovernanceMode,
    documentPrefix: row.DocumentPrefix,
    documentNumberPattern: row.DocumentNumberPattern,
    documentLinkBase: row.DocumentLinkBase,
    reportFooterNotice: row.ReportFooterNotice,
    includeOverviewAdviceByDefault: row.IncludeOverviewAdviceByDefault,
    rowVer: row.RowVer,
  }));

/** Settings > Governance. The proc checks the Admin role again and has the last word. */
export const updateGovernanceSettingsInput = z.object({
  defaultGovernanceMode: governanceModeSchema,
  documentPrefix: z.string().trim().max(DOCUMENT_PREFIX_MAX),
  documentNumberPattern: z
    .string()
    .trim()
    .min(1)
    .max(DOCUMENT_PATTERN_MAX)
    .refine((pattern) => pattern.includes(SEQUENCE_TOKEN), {
      message: `The numbering pattern must include ${SEQUENCE_TOKEN}`,
    })
    .refine((pattern) => longestDocumentNumber(pattern) <= DOCUMENT_NUMBER_MAX, {
      message: `The numbering pattern can make a document number longer than ${DOCUMENT_NUMBER_MAX} characters`,
    }),
  documentLinkBase: z
    .string()
    .trim()
    .max(DOCUMENT_LINK_BASE_MAX)
    .refine((base) => base === "" || /^https?:\/\/[^\s<>"]+$/i.test(base), {
      message: "The document link must start with http:// or https://",
    }),
  reportFooterNotice: z.string().trim().max(FOOTER_NOTICE_MAX),
  includeOverviewAdviceByDefault: z.boolean(),
  rowVer: z.coerce.number().int().nonnegative(),
});

export type UpdateGovernanceSettingsInput = z.input<typeof updateGovernanceSettingsInput>;
export type UpdateGovernanceSettingsParsed = z.infer<typeof updateGovernanceSettingsInput>;

/** One list the preset button touched, and how many options it gained. */
export const presetResultRowSchema = z
  .object({ ListKey: z.string(), Added: z.number().int().nonnegative() })
  .transform((row) => ({ listKey: row.ListKey, added: row.Added }));

export type PresetResult = z.infer<typeof presetResultRowSchema>;

/** Opting one project in or out, with the two settings that belong to that choice. */
export const setProjectGovernanceModeInput = z.object({
  projectId: z.coerce.number().int().positive(),
  governanceMode: governanceModeSchema,
  projectCode: z.string().trim().max(PROJECT_CODE_MAX).nullish(),
  tailoringNotes: z.string().nullish(),
  rowVer: z.coerce.number().int().nonnegative(),
});

export type SetProjectGovernanceModeInput = z.input<typeof setProjectGovernanceModeInput>;
export type SetProjectGovernanceModeParsed = z.infer<typeof setProjectGovernanceModeInput>;

/** What usp_Project_SetGovernanceMode hands back: the project's governance columns, re-versioned. */
export const projectGovernanceRowSchema = z
  .object({
    ProjectId: z.number().int(),
    GovernanceMode: governanceModeSchema,
    ProjectCode: z.string().nullable(),
    TailoringNotes: z.string().nullable(),
    RowVer: z.coerce.number().int().nonnegative(),
  })
  .transform((row) => ({
    projectId: row.ProjectId,
    governanceMode: row.GovernanceMode,
    projectCode: row.ProjectCode,
    tailoringNotes: row.TailoringNotes,
    rowVer: row.RowVer,
  }));

export type ProjectGovernance = z.infer<typeof projectGovernanceRowSchema>;
