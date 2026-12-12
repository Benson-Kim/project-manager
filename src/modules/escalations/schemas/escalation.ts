import { z } from "zod";
import { buildLocationHref, type CrossLinkModuleKey } from "@/modules/cross-links/schemas/location";
import { RAG_STATUSES } from "@/modules/governance/schemas/stage-tolerance";

/** Escalation rules a project manager turns on, in the order the settings list them. */
export const ESCALATION_RULE_KINDS = [
  "milestone_overdue",
  "deliverable_due_soon",
  "supplier_contract_expiring",
  "budget_threshold",
  "meeting_action_overdue",
  "risk_overdue",
  "board_card_overdue",
  "stage_outside_tolerance",
] as const;

export type EscalationRuleKind = (typeof ESCALATION_RULE_KINDS)[number];

/** The one rule measured as a share of the budget; every other rule counts days. */
export function isPercentRule(kind: EscalationRuleKind): boolean {
  return kind === "budget_threshold";
}

/** Rules that read a stage's own tolerances, so they carry no threshold of their own. */
export function hasThreshold(kind: EscalationRuleKind): boolean {
  return kind !== "stage_outside_tolerance";
}

/** Rules that read PRINCE2 stages: only a project run with PRINCE2 can switch them on. */
export function needsPrince2(kind: EscalationRuleKind): boolean {
  return kind === "stage_outside_tolerance";
}

/** Days before the date for these; days past it for the overdue rules. */
export function isLeadTimeRule(kind: EscalationRuleKind): boolean {
  return kind === "deliverable_due_soon" || kind === "supplier_contract_expiring";
}

export const ESCALATION_DAYS_MAX = 365;
export const ESCALATION_PCT_MIN = 1;
export const ESCALATION_PCT_MAX = 999.99;

const rowVer = z.coerce.number().int().nonnegative();
const optionalAmount = z.coerce.number().nullable();
const optionalDays = z.number().int().nullable();

/** One stage as the escalation run reads its tolerance (usp_Escalation_ListStageReadings). */
export const stageReadingRowSchema = z
  .object({
    StageId: z.number().int().positive(),
    PlannedEnd: z.date().nullable(),
    ActualEnd: z.date().nullable(),
    BaselineBudget: optionalAmount,
    ForecastSpend: optionalAmount,
    TimePlusDays: optionalDays,
    TimeMinusDays: optionalDays,
    CostPlusPct: optionalAmount,
    CostMinusPct: optionalAmount,
    CostPlusAmount: optionalAmount,
    CostMinusAmount: optionalAmount,
    ManualStatus: z.enum(RAG_STATUSES).nullable(),
  })
  .transform((row) => ({
    stageId: row.StageId,
    plannedEnd: row.PlannedEnd,
    forecastEnd: row.ActualEnd,
    baselineBudget: row.BaselineBudget,
    forecastCost: row.ForecastSpend,
    timePlusDays: row.TimePlusDays,
    timeMinusDays: row.TimeMinusDays,
    costPlusPct: row.CostPlusPct,
    costMinusPct: row.CostMinusPct,
    costPlusAmount: row.CostPlusAmount,
    costMinusAmount: row.CostMinusAmount,
    manualStatus: row.ManualStatus,
  }));

export const escalationRuleRowSchema = z
  .object({
    EscalationRuleId: z.number().int().positive().nullable(),
    ProjectId: z.number().int().positive(),
    RuleKind: z.enum(ESCALATION_RULE_KINDS),
    IsEnabled: z.boolean(),
    ThresholdDays: z.number().int().nullable(),
    ThresholdPct: z.coerce.number().nullable(),
    RowVer: rowVer.nullable(),
  })
  .transform((row) => ({
    escalationRuleId: row.EscalationRuleId,
    projectId: row.ProjectId,
    ruleKind: row.RuleKind,
    isEnabled: row.IsEnabled,
    thresholdDays: row.ThresholdDays,
    thresholdPct: row.ThresholdPct,
    rowVer: row.RowVer,
  }));

export type EscalationRule = z.output<typeof escalationRuleRowSchema>;

export const upsertEscalationRuleInput = z
  .strictObject({
    projectId: z.number().int().positive(),
    ruleKind: z.enum(ESCALATION_RULE_KINDS),
    isEnabled: z.boolean(),
    thresholdDays: z.number().int().min(0).max(ESCALATION_DAYS_MAX).nullable(),
    thresholdPct: z.number().min(ESCALATION_PCT_MIN).max(ESCALATION_PCT_MAX).nullable(),
    rowVer: rowVer.nullable(),
  })
  .superRefine((input, ctx) => {
    if (!hasThreshold(input.ruleKind)) {
      if (input.thresholdDays !== null || input.thresholdPct !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["thresholdDays"],
          message: "This rule takes no threshold",
        });
      }
      return;
    }
    const percent = isPercentRule(input.ruleKind);
    if (percent && (input.thresholdPct === null || input.thresholdDays !== null)) {
      ctx.addIssue({ code: "custom", path: ["thresholdPct"], message: "Enter a share of budget" });
    }
    if (!percent && (input.thresholdDays === null || input.thresholdPct !== null)) {
      ctx.addIssue({ code: "custom", path: ["thresholdDays"], message: "Enter a number of days" });
    }
  });

export type UpsertEscalationRuleInput = z.input<typeof upsertEscalationRuleInput>;

const instant = z.union([z.string(), z.date()]).transform((value) => new Date(value).toISOString());

export const escalationAlertRowSchema = z
  .object({
    EscalationAlertId: z.coerce.number().int().positive(),
    ProjectId: z.number().int().positive(),
    ProjectName: z.string(),
    RuleKind: z.enum(ESCALATION_RULE_KINDS),
    EntityName: z.string(),
    EntityId: z.number().int().positive(),
    Title: z.string(),
    RaisedAtUtc: instant,
    DismissedAtUtc: instant.nullable(),
  })
  .transform((row) => ({
    escalationAlertId: row.EscalationAlertId,
    projectId: row.ProjectId,
    projectName: row.ProjectName,
    ruleKind: row.RuleKind,
    entityName: row.EntityName,
    entityId: row.EntityId,
    title: row.Title,
    raisedAtUtc: row.RaisedAtUtc,
    dismissedAtUtc: row.DismissedAtUtc,
  }));

export type EscalationAlert = z.output<typeof escalationAlertRowSchema>;

export const dismissEscalationAlertInput = z.strictObject({
  escalationAlertId: z.number().int().positive(),
});

type AlertRoute =
  { module: CrossLinkModuleKey; opensRecord: boolean } | { page: (projectId: number) => string };

/** Where an alert's record opens: the record itself where its page can, else the section. */
const ALERT_ROUTES: Record<string, AlertRoute> = {
  "key-deliverable": { module: "deliverables", opensRecord: true },
  supplier: { module: "suppliers", opensRecord: true },
  project: { module: "financials-monitoring", opensRecord: false },
  "meeting-action-item": { module: "meetings", opensRecord: false },
  "risk-issue": { module: "risks-issues", opensRecord: true },
  "board-card": { module: "board", opensRecord: false },
  "project-stage": { page: (projectId) => `/projects/${projectId}/governance/stages` },
};

export function escalationAlertHref(alert: {
  projectId: number;
  entityName: string;
  entityId: number;
}): string {
  const route = ALERT_ROUTES[alert.entityName];
  if (!route) return `/projects/${alert.projectId}`;
  if ("page" in route) return route.page(alert.projectId);
  const entityId = route.opensRecord ? alert.entityId : null;
  return buildLocationHref({
    moduleKey: route.module,
    projectId: alert.projectId,
    entityId,
    subEntityId: null,
    anchorKind: entityId === null ? "page" : "record",
    anchorKey: null,
  });
}
