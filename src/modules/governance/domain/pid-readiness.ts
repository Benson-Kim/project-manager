import { isEmptyRichText } from "@/lib/rich-text/schema";

/**
 * The project initiation documentation readiness check — a pure read of what the project already
 * holds. It asks for nothing new: every line below is a column, a register or a total the product
 * has carried since long before the governance suite, so a project that was run well is ready
 * without anyone retyping it.
 */

export const PID_CHECKS = [
  "mandate",
  "problemStatement",
  "doNothing",
  "alternativeSolutions",
  "expectedBenefits",
  "successMetrics",
  "estimatedRoi",
  "projectScope",
  "keyDependencies",
  "objectives",
  "deliverables",
  "financialBaseline",
  "tailoringNotes",
] as const;

export type PidCheck = (typeof PID_CHECKS)[number];

/** The project columns the checklist reads. Rich text counts as filled only when it has content. */
export interface PidProjectFields {
  Mandate: string | null;
  ProblemStatement: string | null;
  DoNothing: string | null;
  AlternativeSolutions: string | null;
  ExpectedBenefits: string | null;
  SuccessMetrics: string | null;
  EstimatedRoi: string | null;
  ProjectScope: string | null;
  KeyDependencies: string | null;
  TailoringNotes?: string | null;
}

/** What the registers hold, counted by the page that renders the card. */
export interface PidRegisterTotals {
  objectives: number;
  deliverables: number;
  /** How many financials the project has: one drawn up is its cost baseline. */
  financials: number;
}

export interface PidReadiness {
  checks: { check: PidCheck; done: boolean }[];
  done: number;
  total: number;
}

const filled = (value: string | null | undefined): boolean =>
  typeof value === "string" && value.trim() !== "" && !isEmptyRichText(value);

export function pidReadiness(project: PidProjectFields, totals: PidRegisterTotals): PidReadiness {
  const byCheck: Record<PidCheck, boolean> = {
    mandate: filled(project.Mandate),
    problemStatement: filled(project.ProblemStatement),
    doNothing: filled(project.DoNothing),
    alternativeSolutions: filled(project.AlternativeSolutions),
    expectedBenefits: filled(project.ExpectedBenefits),
    successMetrics: filled(project.SuccessMetrics),
    estimatedRoi: filled(project.EstimatedRoi),
    projectScope: filled(project.ProjectScope),
    keyDependencies: filled(project.KeyDependencies),
    objectives: totals.objectives > 0,
    deliverables: totals.deliverables > 0,
    financialBaseline: totals.financials > 0,
    tailoringNotes: filled(project.TailoringNotes),
  };
  const checks = PID_CHECKS.map((check) => ({ check, done: byCheck[check] }));
  return { checks, done: checks.filter((c) => c.done).length, total: checks.length };
}
