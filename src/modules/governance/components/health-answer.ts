import type { HealthCause, HealthRag, ProjectHealthSummary } from "../schemas/portfolio";
import type { ReportType } from "../schemas/report";
import { isOpenProject } from "./portfolio-health";

export type HealthCheck =
  | "dates-clear"
  | "dates-empty"
  | "spending-clear"
  | "spending-no-budget"
  | "spending-mixed"
  | "budgets-agree"
  | "budgets-too-few"
  | "risks-clear"
  | "report-green"
  | "report-none";

/**
 * What a project with no causes was checked for. An area the person may not read gives no line, so
 * the answer is the same whether it holds nothing or something hidden from them.
 */
export function healthChecks(summary: ProjectHealthSummary): HealthCheck[] {
  const checks: HealthCheck[] = [];
  if (summary.CanReadDeliverables) {
    checks.push(summary.WeightedProgressPct === null ? "dates-empty" : "dates-clear");
  }
  if (summary.CanReadFinancials) {
    if (summary.MixedCurrency) checks.push("spending-mixed");
    else if (!summary.AuthorisedBudget) checks.push("spending-no-budget");
    // A budget with no burn means the invoices are hidden from this person.
    else if (summary.BurnPct !== null) checks.push("spending-clear");
    const figures = [
      summary.CharterEstimateBudget,
      summary.AuthorisedBudget,
      summary.WbsTotalBudget,
    ].filter((value) => value !== null);
    checks.push(figures.length < 2 ? "budgets-too-few" : "budgets-agree");
  }
  if (summary.CanReadRisks) checks.push("risks-clear");
  if (summary.CanReadGovernance) {
    if (summary.LatestReportType === null) checks.push("report-none");
    else if (summary.LatestReportRag === "Green") checks.push("report-green");
  }
  return checks;
}

export interface HealthAnswer {
  /** "changing": the colour and the causes were read either side of a change. */
  state: "causes" | "clear" | "unrated" | "changing";
  rag: HealthRag | null;
  /** The status of a project that is over; null while it is being run. */
  finishedStatus: string | null;
  checks: HealthCheck[];
  report: { type: ReportType; number: string | null } | null;
  causes: HealthCause[];
}

/**
 * One answer out of two reads. Causes, when there are any, decide the colour; "clear" needs the
 * colour read to be Green as well, so nothing ever says all is well under a Red or Amber colour.
 */
export function healthAnswer(summary: ProjectHealthSummary, causes: HealthCause[]): HealthAnswer {
  const state =
    causes.length > 0
      ? "causes"
      : summary.ComputedHealthRag === "Green"
        ? "clear"
        : summary.ComputedHealthRag === null
          ? "unrated"
          : "changing";
  return {
    state,
    rag:
      state === "causes"
        ? causes.some((cause) => cause.Rag === "Red")
          ? "Red"
          : "Amber"
        : state === "clear"
          ? "Green"
          : null,
    finishedStatus: isOpenProject(summary) ? null : summary.ProjectStatus,
    checks: state === "clear" ? healthChecks(summary) : [],
    report:
      summary.LatestReportType === null
        ? null
        : { type: summary.LatestReportType, number: summary.LatestReportNumber },
    causes,
  };
}
