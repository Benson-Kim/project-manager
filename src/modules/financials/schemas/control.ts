import { z } from "zod";
import { rowVerSchema } from "@/modules/projects/schemas/project";
import { centsFromDb, centsToDecimal } from "../calc/money";
import { sectionSchema } from "./fields";

/**
 * Cost control across a project's money figures: the reconciliation between the charter, the
 * WBS and the financials (usp_Financial_GetReconciliation) and the live earned value
 * (usp_Financial_GetEvmSnapshot). Row schemas mirror the procs; amounts leave as decimal text.
 */

const decimal = z.union([z.number(), z.string()]);
const money = (v: number | string | null) => (v === null ? null : centsToDecimal(centsFromDb(v)));
const ratio = z
  .union([z.number(), z.string()])
  .nullable()
  .transform((v) => (v === null ? null : Number(v)));
const dayText = z
  .union([z.date(), z.string()])
  .transform((v) => (typeof v === "string" ? v.slice(0, 10) : v.toISOString().slice(0, 10)));

// ── Reconciliation ───────────────────────────────────────────────────────────

export const reconProjectRowSchema = z.object({
  ProjectId: z.number().int(),
  CharterFinancingCost: decimal.nullable(),
  CharterRecurrentCost: decimal.nullable(),
  WbsTotalBudget: decimal.nullable(),
  CurrencyCode: z.string().nullable(),
  MixedCurrency: z.boolean(),
  FinancialCount: z.number().int(),
  RowVer: rowVerSchema,
});

export const reconFinancialRowSchema = z.object({
  FinancialId: z.number().int(),
  Title: z.string().nullable(),
  CurrencyCode: z.string(),
  Budget: decimal.nullable(),
  BudgetIncludesTax: z.boolean(),
  FirstFiscalYear: z.number().int(),
  HorizonYears: z.number().int(),
  EscalationRate: decimal,
  LinkedLines: z.number().int(),
  OutOfSyncLines: z.number().int(),
});

export const reconLineRowSchema = z.object({
  FinancialId: z.number().int(),
  FinancialLineId: z.number().int(),
  Section: sectionSchema,
  FinancialTaxProfileId: z.number().int().nullable(),
  IsRecurrent: z.boolean(),
});

export const reconAmountRowSchema = z.object({
  FinancialLineId: z.number().int(),
  FiscalYear: z.number().int(),
  Amount: decimal,
});

export const reconProfileRowSchema = z.object({
  FinancialId: z.number().int(),
  FinancialTaxProfileId: z.number().int(),
  Rate: decimal,
  Steps: z.string(),
});

export type ReconProjectRow = z.infer<typeof reconProjectRowSchema>;
export type ReconFinancialRow = z.infer<typeof reconFinancialRowSchema>;
export type ReconLineRow = z.infer<typeof reconLineRowSchema>;
export type ReconAmountRow = z.infer<typeof reconAmountRowSchema>;
export type ReconProfileRow = z.infer<typeof reconProfileRowSchema>;

/** usp_Financial_GetReconciliation's five result sets, parsed. */
export interface ReconciliationSets {
  project: ReconProjectRow;
  financials: ReconFinancialRow[];
  lines: ReconLineRow[];
  amounts: ReconAmountRow[];
  profiles: ReconProfileRow[];
}

export function toReconciliationSets(sets: unknown[][]): ReconciliationSets | null {
  const [projectRows = [], financialRows = [], lineRows = [], amountRows = [], profileRows = []] =
    sets;
  if (!projectRows[0]) return null;
  return {
    project: reconProjectRowSchema.parse(projectRows[0]),
    financials: financialRows.map((r) => reconFinancialRowSchema.parse(r)),
    lines: lineRows.map((r) => reconLineRowSchema.parse(r)),
    amounts: amountRows.map((r) => reconAmountRowSchema.parse(r)),
    profiles: profileRows.map((r) => reconProfileRowSchema.parse(r)),
  };
}

/** Which figure "Update charter estimate" copies into the charter. */
export const CHARTER_SOURCES = ["planned", "authorised", "wbs"] as const;
export type CharterSource = (typeof CHARTER_SOURCES)[number];

export const setCharterEstimateInput = z.object({
  projectId: z.coerce.number().int().positive(),
  source: z.enum(CHARTER_SOURCES),
  rowVer: rowVerSchema,
});

export type SetCharterEstimateInput = z.input<typeof setCharterEstimateInput>;

export const charterEstimateRowSchema = z.object({
  ProjectId: z.number().int(),
  FinancingCost: decimal.nullable(),
  RecurrentCost: decimal.nullable(),
  RowVer: rowVerSchema,
});

export const reconciliationInput = z.object({ projectId: z.coerce.number().int().positive() });

// ── Live earned value ────────────────────────────────────────────────────────

const VALUE_SOURCES = ["baseline", "financial"] as const;

export const evmSnapshotRowSchema = z.object({
  ProjectId: z.number().int(),
  AsOfDate: dayText,
  CurrencyCode: z.string().nullable(),
  MixedCurrency: z.boolean(),
  BacSource: z.enum(VALUE_SOURCES),
  PvSource: z.enum(VALUE_SOURCES),
  ProjectBaselineId: z.number().int().nullable(),
  CanReadDeliverables: z.boolean(),
  CanReadTransactions: z.boolean(),
  LabourIncluded: z.boolean(),
  BAC: decimal.nullable(),
  PV: decimal.nullable(),
  EV: decimal.nullable(),
  AC: decimal.nullable(),
  AcLabour: decimal.nullable(),
  CPI: ratio,
  SPI: ratio,
  EAC: decimal.nullable(),
  ETC: decimal.nullable(),
  VAC: decimal.nullable(),
  TCPI: ratio,
  PercentComplete: ratio,
  PlannedHours: ratio,
  ActualHours: ratio,
});

export const evmItemRowSchema = z.object({
  KeyDeliverableId: z.number().int(),
  ItemName: z.string().nullable(),
  Budget: decimal.nullable(),
  Completion: z.union([z.number(), z.string()]).transform(Number),
  PlannedHours: ratio,
  ActualHours: ratio,
});

export const evmWeekRowSchema = z.object({
  WeekStart: dayText,
  Hours: ratio,
});

export interface EvmItemDto {
  id: number;
  name: string;
  budget: string | null;
  completion: number;
  plannedHours: number | null;
  actualHours: number | null;
}

/** The live earned value a page hands to the project math cards; money as decimal text. */
export interface EvmSnapshotDto {
  projectId: number;
  asOf: string;
  currency: string | null;
  mixedCurrency: boolean;
  bacSource: (typeof VALUE_SOURCES)[number];
  pvSource: (typeof VALUE_SOURCES)[number];
  baselineId: number | null;
  canReadDeliverables: boolean;
  canReadTransactions: boolean;
  labourIncluded: boolean;
  bac: string | null;
  pv: string | null;
  ev: string | null;
  ac: string | null;
  acLabour: string | null;
  cpi: number | null;
  spi: number | null;
  eac: string | null;
  etc: string | null;
  vac: string | null;
  tcpi: number | null;
  percentComplete: number | null;
  plannedHours: number | null;
  actualHours: number | null;
  items: EvmItemDto[];
  /** Hours logged per week, oldest first, the last one holding the as-of day. */
  weeks: { weekStart: string; hours: number | null }[];
}

export function toEvmSnapshotDto(sets: unknown[][]): EvmSnapshotDto | null {
  const [snapshotRows = [], itemRows = [], weekRows = []] = sets;
  if (!snapshotRows[0]) return null;
  const s = evmSnapshotRowSchema.parse(snapshotRows[0]);
  return {
    projectId: s.ProjectId,
    asOf: s.AsOfDate,
    currency: s.CurrencyCode,
    mixedCurrency: s.MixedCurrency,
    bacSource: s.BacSource,
    pvSource: s.PvSource,
    baselineId: s.ProjectBaselineId,
    canReadDeliverables: s.CanReadDeliverables,
    canReadTransactions: s.CanReadTransactions,
    labourIncluded: s.LabourIncluded,
    bac: money(s.BAC),
    pv: money(s.PV),
    ev: money(s.EV),
    ac: money(s.AC),
    acLabour: money(s.AcLabour),
    cpi: s.CPI,
    spi: s.SPI,
    eac: money(s.EAC),
    etc: money(s.ETC),
    vac: money(s.VAC),
    tcpi: s.TCPI,
    percentComplete: s.PercentComplete,
    plannedHours: s.PlannedHours,
    actualHours: s.ActualHours,
    items: itemRows.map((raw) => {
      const i = evmItemRowSchema.parse(raw);
      return {
        id: i.KeyDeliverableId,
        name: i.ItemName?.trim() || `#${i.KeyDeliverableId}`,
        budget: money(i.Budget),
        completion: i.Completion,
        plannedHours: i.PlannedHours,
        actualHours: i.ActualHours,
      };
    }),
    weeks: weekRows.map((raw) => {
      const w = evmWeekRowSchema.parse(raw);
      return { weekStart: w.WeekStart, hours: w.Hours };
    }),
  };
}
