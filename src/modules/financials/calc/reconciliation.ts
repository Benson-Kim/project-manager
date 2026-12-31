import type { CharterSource, ReconciliationSets } from "../schemas/control";
import { buildPlan, type CalcLine, type CalcTaxProfile } from "./engine";
import { centsFromDb, centsToDecimal, microsFromDb, shareOf } from "./money";

/**
 * Where a project's money figures stand against each other: the charter's estimate, the WBS
 * total, the financials' authorised budgets and what their lines plan. Each financial's plan is
 * built by the calculator engine on its own basis (tax included when its budget includes tax),
 * so it compares with its authorised budget. Amounts in different currencies are never added:
 * when the financials use several, every project-wide amount is null.
 */

/** Two figures drift apart when they differ by more than this share of the larger (5 %). */
export const DRIFT_TOLERANCE_MICROS = 50_000n;

export interface FinancialReconciliation {
  id: number;
  title: string | null;
  currency: string;
  authorised: string | null;
  planned: string;
  linkedLines: number;
  /** Lines that came from a WBS item and no longer add up to its budget. */
  outOfSyncLines: number;
}

export interface Reconciliation {
  projectId: number;
  rowVer: number;
  currency: string | null;
  mixedCurrency: boolean;
  charter: string | null;
  wbs: string | null;
  authorised: string | null;
  planned: string | null;
  financials: FinancialReconciliation[];
  outOfSyncLines: number;
  comparable: boolean;
  /** Two or more known figures differ by more than the tolerance of the largest. */
  hasDrift: boolean;
}

const cents = (v: number | string | null) => (v === null ? null : centsFromDb(v));
const text = (v: bigint | null) => (v === null ? null : centsToDecimal(v));

function stepsOf(json: string): { fromFiscalYear: number; rateMicros: bigint }[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((step: { fromFiscalYear?: unknown; rate?: unknown }) =>
      typeof step.fromFiscalYear === "number" &&
      (typeof step.rate === "number" || typeof step.rate === "string")
        ? [{ fromFiscalYear: step.fromFiscalYear, rateMicros: microsFromDb(step.rate) }]
        : [],
    );
  } catch {
    return [];
  }
}

const knownOf = (figures: readonly (bigint | null)[]) =>
  figures.filter((f): f is bigint => f !== null);

/** At least two known figures, one of them above zero. */
export function comparable(figures: readonly (bigint | null)[]): boolean {
  const known = knownOf(figures);
  return known.length >= 2 && known.some((f) => f > 0n);
}

/** Whether comparable figures differ by more than the tolerance of the largest. */
export function drifts(figures: readonly (bigint | null)[]): boolean {
  if (!comparable(figures)) return false;
  const known = knownOf(figures);
  const max = known.reduce((a, b) => (b > a ? b : a));
  const min = known.reduce((a, b) => (b < a ? b : a));
  return max - min > shareOf(max, DRIFT_TOLERANCE_MICROS);
}

export function reconcile(sets: ReconciliationSets): Reconciliation {
  const { project } = sets;
  const amountsByLine = new Map<number, Map<number, bigint>>();
  for (const a of sets.amounts) {
    const forLine = amountsByLine.get(a.FinancialLineId) ?? new Map<number, bigint>();
    forLine.set(a.FiscalYear, centsFromDb(a.Amount));
    amountsByLine.set(a.FinancialLineId, forLine);
  }

  const plannedByFinancial = new Map<number, bigint>();
  const financials = sets.financials.map((f): FinancialReconciliation => {
    const lines: CalcLine[] = sets.lines
      .filter((l) => l.FinancialId === f.FinancialId)
      .map((l) => ({
        id: l.FinancialLineId,
        section: l.Section,
        taxProfileId: l.FinancialTaxProfileId,
        isRecurrent: l.IsRecurrent,
        amounts: amountsByLine.get(l.FinancialLineId) ?? new Map(),
      }));
    const profiles: CalcTaxProfile[] = sets.profiles
      .filter((p) => p.FinancialId === f.FinancialId)
      .map((p) => ({
        id: p.FinancialTaxProfileId,
        rateMicros: microsFromDb(p.Rate),
        steps: stepsOf(p.Steps),
      }));
    const plan = buildPlan(
      {
        firstFiscalYear: f.FirstFiscalYear,
        horizonYears: f.HorizonYears,
        escalationMicros: microsFromDb(f.EscalationRate),
        flagThresholdMicros: 0n,
      },
      profiles,
      lines,
    );
    const plannedCents = f.BudgetIncludesTax ? plan.total.withTax : plan.total.beforeTax;
    plannedByFinancial.set(f.FinancialId, plannedCents);
    return {
      id: f.FinancialId,
      title: f.Title,
      currency: f.CurrencyCode,
      authorised: text(cents(f.Budget)),
      planned: centsToDecimal(plannedCents),
      linkedLines: f.LinkedLines,
      outOfSyncLines: f.OutOfSyncLines,
    };
  });

  const single = !project.MixedCurrency;
  const budgets = sets.financials
    .map((f) => cents(f.Budget))
    .filter((b): b is bigint => b !== null);
  const authorised = single && budgets.length > 0 ? budgets.reduce((a, b) => a + b, 0n) : null;
  const planned =
    single && financials.length > 0
      ? [...plannedByFinancial.values()].reduce((a, b) => a + b, 0n)
      : null;
  const charter = cents(project.CharterFinancingCost);
  const wbs = cents(project.WbsTotalBudget);
  const figures = [charter, wbs, single ? authorised : null, planned];

  return {
    projectId: project.ProjectId,
    rowVer: project.RowVer,
    currency: single ? project.CurrencyCode : null,
    mixedCurrency: project.MixedCurrency,
    charter: text(charter),
    wbs: text(wbs),
    authorised: text(authorised),
    planned: text(planned),
    financials,
    outOfSyncLines: financials.reduce((n, f) => n + f.outOfSyncLines, 0),
    comparable: comparable(figures),
    hasDrift: drifts(figures),
  };
}

/** The amount "Update charter estimate" writes for a source; null when that figure is unknown. */
export function charterEstimateFrom(r: Reconciliation, source: CharterSource): string | null {
  if (r.mixedCurrency) return null;
  return source === "planned" ? r.planned : source === "authorised" ? r.authorised : r.wbs;
}
