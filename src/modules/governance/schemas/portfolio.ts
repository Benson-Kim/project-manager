import { z } from "zod";
import { actorAccessSchema } from "@/lib/auth/actor-access";
import { GOVERNANCE_MODES } from "@/lib/governance-mode";
import { HEALTH_RAGS, type HealthRag } from "@/components/ui/rag-pill";
import { RELEASE_STATES, REPORT_TYPES } from "./report";

export { HEALTH_RAGS, type HealthRag };

const id = z.coerce.number().int().positive();
const nullableDate = z.coerce.date().nullable();
const nullableString = z.string().nullable();
const nullableNumber = z.preprocess(
  (value) => (value === null || value === undefined || value === "" ? null : value),
  z.coerce.number().nullable(),
);
const nullableCount = z.preprocess(
  (value) => (value === null || value === undefined ? null : value),
  z.coerce.number().int().nonnegative().nullable(),
);
const bit = z.preprocess(
  (value) =>
    value === 1 || value === "1" || value === "true"
      ? true
      : value === 0 || value === "0" || value === "false"
        ? false
        : value,
  z.boolean(),
);
const nullableBit = z.preprocess((value) => (value === undefined ? null : value), bit.nullable());

/**
 * Project health as usp_Project_PortfolioSummary and usp_Project_HealthSummary return it, both
 * from dbo.ufn_Project_HealthMetrics. A figure whose module the person may not read arrives as
 * NULL, never as zero, so a view can leave it out rather than show a false "none".
 */

export const healthRag = z.enum(HEALTH_RAGS);

const governanceMode = z
  .enum(GOVERNANCE_MODES)
  .nullable()
  .transform((mode) => mode ?? "Standard");

const healthFigures = {
  WeightedProgressPct: nullableNumber,
  OverdueDeliverablesCount: nullableCount,
  OverdueMilestonesCount: nullableCount,
  NextMilestoneName: nullableString,
  NextMilestoneDate: nullableDate,
  OpenHighRisksCount: nullableCount,
  OpenActionsCount: nullableCount,
  AuthorisedBudget: nullableNumber,
  CommittedAmount: nullableNumber,
  ActualSpent: nullableNumber,
  /** The one currency every money figure above is in; money in several is never added. */
  CurrencyCode: nullableString,
  MixedCurrency: nullableBit,
  BurnPct: nullableNumber,
  LatestReportId: id.nullable(),
  LatestReportType: z.enum(REPORT_TYPES).nullable(),
  LatestReportRag: healthRag.nullable(),
  LatestReportDate: nullableDate,
  ComputedHealthRag: healthRag.nullable(),
};

export const portfolioProjectRowSchema = z.object({
  ProjectId: id,
  ProjectCode: nullableString,
  ProjectName: z.string(),
  ProjectStatus: nullableString,
  ProjectPhase: nullableString,
  ProjectPriority: nullableString,
  ProjectManager: nullableString,
  StartDate: nullableDate,
  EndDate: nullableDate,
  GovernanceMode: governanceMode,
  ActorAccess: actorAccessSchema,
  ...healthFigures,
});

export type PortfolioProjectRow = z.infer<typeof portfolioProjectRowSchema>;

export const projectHealthSummarySchema = z.object({
  ProjectId: id,
  ProjectCode: nullableString,
  ProjectName: z.string(),
  ProjectStatus: nullableString,
  ProjectPhase: nullableString,
  StartDate: nullableDate,
  EndDate: nullableDate,
  GovernanceMode: governanceMode,
  ActorAccess: actorAccessSchema,
  CanReadDeliverables: bit,
  CanReadFinancials: bit,
  CanReadRisks: bit,
  CanReadMeetings: bit,
  CanReadGovernance: bit,
  NextMilestoneId: id.nullable(),
  BaselineDeltaDays: z.preprocess(
    (value) => (value === undefined ? null : value),
    z.coerce.number().int().nullable(),
  ),
  CriticalFinishDate: nullableDate,
  WbsTotalBudget: nullableNumber,
  CharterEstimateBudget: nullableNumber,
  HasBudgetDrift: nullableBit,
  LatestReportNumber: nullableString,
  LatestReportReleaseState: z.enum(RELEASE_STATES).nullable(),
  DraftReportsCount: nullableCount,
  ...healthFigures,
  RegisterHealthRag: healthRag.nullable(),
});

export type ProjectHealthSummary = z.infer<typeof projectHealthSummarySchema>;

/** Burn above these turns a project amber, then red; the database applies the same limits. */
export const HIGH_BURN_PCT = 90;
export const OVER_BURN_PCT = 100;

/** What can turn a project red or amber, in the order the list shows them. */
export const HEALTH_CAUSES = [
  "overdue-milestone",
  "over-budget",
  "report-red",
  "overdue-item",
  "high-burn",
  "high-risk",
  "budget-drift",
  "report-amber",
] as const;
export type HealthCauseKind = (typeof HEALTH_CAUSES)[number];

/** The causes by the area of the project they speak for, and the colour each one gives. */
export const HEALTH_AREAS = [
  { area: "schedule", red: ["overdue-milestone"], amber: ["overdue-item"] },
  { area: "budget", red: ["over-budget"], amber: ["high-burn", "budget-drift"] },
  { area: "risks", red: [], amber: ["high-risk"] },
  { area: "report", red: ["report-red"], amber: ["report-amber"] },
] as const satisfies readonly {
  area: string;
  red: readonly HealthCauseKind[];
  amber: readonly HealthCauseKind[];
}[];

/** One record behind a project's health colour, as usp_Project_HealthCauses returns it. */
export const healthCauseSchema = z.object({
  Cause: z.enum(HEALTH_CAUSES),
  Rag: healthRag,
  /** How many records share the cause; only the first 500 are sent. */
  CauseCount: z.coerce.number().int().positive(),
  RecordId: id.nullable(),
  RecordTitle: nullableString,
  RecordDate: nullableDate,
  BurnPct: nullableNumber,
  ActualSpent: nullableNumber,
  AuthorisedBudget: nullableNumber,
  CharterEstimateBudget: nullableNumber,
  WbsTotalBudget: nullableNumber,
  CurrencyCode: nullableString,
});
export type HealthCause = z.infer<typeof healthCauseSchema>;

export const listHealthCausesInput = z.object({ projectId: id });
