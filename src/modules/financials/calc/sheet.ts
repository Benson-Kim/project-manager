import type { SheetDto } from "../schemas/financial";
import {
  buildMonitor,
  buildPlan,
  type CalcLine,
  type CalcSettings,
  type CalcTaxProfile,
  type CalcTransaction,
  type Monitor,
  type Plan,
} from "./engine";
import { parseFraction, parseMoney } from "./money";

/**
 * The sheet a page loads (SheetDto: exact decimal text) as the engine's
 * inputs (bigint cents and micros), and the plan and monitor built from it.
 * Pure, so the planner can recompute in the browser as people type.
 */

const cents = (text: string) => parseMoney(text) ?? 0n;
const micros = (text: string) => parseFraction(text) ?? 0n;

export function calcSettings(sheet: SheetDto): CalcSettings {
  const f = sheet.financial;
  return {
    firstFiscalYear: f.firstFiscalYear,
    horizonYears: f.horizonYears,
    escalationMicros: micros(f.escalationRate),
    flagThresholdMicros: micros(f.flagThresholdRate),
  };
}

export function calcProfiles(sheet: SheetDto): CalcTaxProfile[] {
  return sheet.profiles.map((p) => ({
    id: p.id,
    rateMicros: micros(p.rate),
    steps: p.steps.map((s) => ({ fromFiscalYear: s.fromFiscalYear, rateMicros: micros(s.rate) })),
  }));
}

export function calcLines(sheet: SheetDto): CalcLine[] {
  return sheet.lines.map((l) => ({
    id: l.id,
    section: l.section,
    taxProfileId: l.taxProfileId,
    isRecurrent: l.isRecurrent,
    supplierId: l.supplierId,
    amounts: new Map(
      Object.entries(l.amounts).map(([year, amount]) => [Number(year), cents(amount)]),
    ),
  }));
}

/**
 * Invoices and purchase orders, never an amount still expected. That one is a forecast: it
 * belongs to the stage's forecast spend, and counting it here would raise reported expenditure
 * and shrink the remaining budget the moment someone wrote down what they expect to pay.
 */
export function calcTransactions(sheet: SheetDto): CalcTransaction[] {
  return sheet.transactions
    .filter((t) => !t.isForecast)
    .map((t) => ({
      id: t.id,
      lineId: t.lineId,
      fiscalYear: t.fiscalYear,
      amountCents: cents(t.amount),
      taxRateMicros: micros(t.taxRate),
      kind: t.kind,
      commitmentId: t.commitmentId,
      supplierId: t.supplierId,
    }));
}

export interface SheetResult {
  plan: Plan;
  monitor: Monitor;
}

export function calculateSheet(sheet: SheetDto): SheetResult {
  const settings = calcSettings(sheet);
  const lines = calcLines(sheet);
  const plan = buildPlan(settings, calcProfiles(sheet), lines);
  return { plan, monitor: buildMonitor(settings, plan, lines, calcTransactions(sheet)) };
}
