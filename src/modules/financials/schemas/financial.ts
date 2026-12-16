import { z } from "zod";
import { actorAccessFields } from "@/lib/auth/actor-access";
import { messages } from "@/lib/messages";
import type { AttachmentRow } from "@/modules/file-storage/schemas/attachment";
import { rowVerSchema } from "@/lib/schemas/row-ver";
import { currencyOrNone } from "@/lib/currency/currencies";
import {
  centsFromDb,
  centsToDecimal,
  microsFromDb,
  microsToFraction,
  parseMoney,
} from "../calc/money";
import {
  savedDocumentRowSchema,
  toDocumentDto,
  toDocumentFiles,
  type DocumentDto,
} from "./documents";
import {
  budgetAmountText,
  fiscalYearSchema,
  horizonSchema,
  labelListSchema,
  optionalBudgetAmountText,
  optionalText,
  percentText,
  currencySchema,
  sectionSchema,
  startMonthSchema,
  transactionAmountText,
} from "./fields";

/**
 * Project financials (ADR-0029): row schemas mirror the procs' SELECT shapes;
 * the Dto types are what pages pass to client components. Amounts and rates
 * leave the server as exact decimal text (the driver returns DECIMAL as a
 * float), never as numbers.
 */

const M = messages.financials;
const FC = messages.financialControl;

const decimal = z.union([z.number(), z.string()]);
const money = (v: number | string) => centsToDecimal(centsFromDb(v));
const fraction = (v: number | string) => microsToFraction(microsFromDb(v));

/** 'committed' is a purchase order; 'actual' an invoice or credit note, drawn against one or not. */
export const TRANSACTION_KINDS = ["actual", "committed"] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];

const labelsJson = z
  .string()
  .transform((text) => labelListSchema.catch([]).parse(JSON.parse(text)));

export const financialRowSchema = z.object({
  FinancialId: z.number().int(),
  ProjectId: z.number().int(),
  Title: z.string().nullable(),
  TemplateName: z.string().nullable(),
  ProjectNumber: z.number().int().nullable(),
  Acquisition: z.string().nullable(),
  GlGrandLivre: z.string().nullable(),
  BudgetEnvelope: z.string().nullable(),
  Budget: decimal.nullable(),
  BudgetIncludesTax: z.boolean(),
  SpendBy: z.string().nullable(),
  RecurrentFees: decimal.nullable(),
  ContractTimeframe: z.string().nullable(),
  FirstFiscalYear: z.number().int(),
  HorizonYears: z.number().int(),
  FiscalYearStartMonth: z.number().int(),
  EscalationRate: decimal,
  FlagThresholdRate: decimal,
  CostCategories: labelsJson,
  FundingSources: labelsJson,
  CurrencyCode: z.string(),
  CreatedAtUtc: z.date(),
  UpdatedAtUtc: z.date().nullable(),
  RowVer: rowVerSchema,
});

export type FinancialRow = z.infer<typeof financialRowSchema>;

export interface FinancialDto {
  id: number;
  projectId: number;
  title: string;
  templateName: string | null;
  projectNumber: number | null;
  acquisition: string | null;
  glGrandLivre: string | null;
  budgetEnvelope: string | null;
  budget: string | null;
  /** Whether the authorised budget is tax included (else before tax). */
  budgetIncludesTax: boolean;
  spendBy: string | null;
  recurrentFees: string | null;
  contractTimeframe: string | null;
  firstFiscalYear: number;
  horizonYears: number;
  startMonth: number;
  escalationRate: string;
  flagThresholdRate: string;
  costCategories: string[];
  fundingSources: string[];
  /** The currency figures are shown in, or "" for no symbol (ADR-0051). */
  currency: string;
  rowVer: number;
}

export function toFinancialDto(row: FinancialRow): FinancialDto {
  return {
    id: row.FinancialId,
    projectId: row.ProjectId,
    title: row.Title ?? "",
    templateName: row.TemplateName,
    projectNumber: row.ProjectNumber,
    acquisition: row.Acquisition,
    glGrandLivre: row.GlGrandLivre,
    budgetEnvelope: row.BudgetEnvelope,
    budget: row.Budget === null ? null : money(row.Budget),
    budgetIncludesTax: row.BudgetIncludesTax,
    spendBy: row.SpendBy,
    recurrentFees: row.RecurrentFees === null ? null : money(row.RecurrentFees),
    contractTimeframe: row.ContractTimeframe,
    firstFiscalYear: row.FirstFiscalYear,
    horizonYears: row.HorizonYears,
    startMonth: row.FiscalYearStartMonth,
    escalationRate: fraction(row.EscalationRate),
    flagThresholdRate: fraction(row.FlagThresholdRate),
    costCategories: row.CostCategories,
    fundingSources: row.FundingSources,
    currency: currencyOrNone(row.CurrencyCode),
    rowVer: row.RowVer,
  };
}

export const financialListRowSchema = z.object({
  FinancialId: z.number().int(),
  ProjectId: z.number().int(),
  Title: z.string().nullable(),
  TemplateName: z.string().nullable(),
  ProjectNumber: z.number().int().nullable(),
  BudgetEnvelope: z.string().nullable(),
  Budget: decimal.nullable(),
  RecurrentFees: decimal.nullable(),
  ContractTimeframe: z.string().nullable(),
  FirstFiscalYear: z.number().int(),
  HorizonYears: z.number().int(),
  FiscalYearStartMonth: z.number().int(),
  CurrencyCode: z.string(),
  LineCount: z.number().int(),
  DocumentCount: z.number().int(),
  DocumentsRequired: z.number().int(),
  DocumentsNotRequired: z.number().int(),
  DocumentsUndecided: z.number().int(),
  DocumentsRequiredWithFile: z.number().int(),
  CreatedAtUtc: z.date(),
  UpdatedAtUtc: z.date().nullable(),
  RowVer: rowVerSchema,
  TotalCount: z.number().int(),
  ...actorAccessFields,
});

export type FinancialListRow = z.infer<typeof financialListRowSchema>;

export const taxProfileRowSchema = z.object({
  FinancialTaxProfileId: z.number().int(),
  Name: z.string(),
  Rate: decimal,
  SortOrder: z.number().int(),
  Steps: z.string(),
  RowVer: rowVerSchema,
});

const stepsJson = z.array(z.object({ fromFiscalYear: z.number().int(), rate: decimal }));

export interface TaxProfileDto {
  id: number;
  name: string;
  rate: string;
  /** Rate changes from a fiscal year on, earliest first. */
  steps: { fromFiscalYear: number; rate: string }[];
}

export const lineRowSchema = z.object({
  FinancialLineId: z.number().int(),
  Section: sectionSchema,
  Description: z.string(),
  CostCategory: z.string().nullable(),
  FundingSource: z.string().nullable(),
  Supplier: z.string().nullable(),
  GlAccount: z.string().nullable(),
  FinancialTaxProfileId: z.number().int().nullable(),
  IsRecurrent: z.boolean(),
  Comments: z.string().nullable(),
  SortOrder: z.number().int(),
  SupplierId: z.number().int().nullable(),
  KeyDeliverableId: z.number().int().nullable(),
  /** The management stage the line is placed in, null when it is in none (migration 123). */
  StageId: z.number().int().nullable().optional(),
  RowVer: rowVerSchema,
});

/** A sheet line also carries its WBS item's rolled-up budget as the reader may see it. */
const sheetLineRowSchema = lineRowSchema.extend({ WbsBudget: decimal.nullable() });

/** A line as a write proc returns it: its amounts as JSON (dbo.ufn_FinancialLine_Row). */
export const savedLineRowSchema = lineRowSchema.extend({
  FinancialId: z.number().int(),
  Amounts: z.string(),
});

export const amountRowSchema = z.object({
  FinancialLineId: z.number().int(),
  FiscalYear: z.number().int(),
  Amount: decimal,
});

export interface LineDto {
  id: number;
  section: z.infer<typeof sectionSchema>;
  description: string;
  costCategory: string | null;
  fundingSource: string | null;
  supplier: string | null;
  glAccount: string | null;
  taxProfileId: number | null;
  isRecurrent: boolean;
  comments: string | null;
  supplierId: number | null;
  /** The WBS item the line came from, and that item's rolled-up budget (null: hidden or none). */
  keyDeliverableId: number | null;
  wbsBudget: string | null;
  /** Typed pre-tax amounts, fiscal year -> "1234.50". */
  amounts: Record<number, string>;
  /** The management stage the line is placed in, null when it is in none. */
  stageId: number | null;
  rowVer: number;
}

export const transactionRowSchema = z.object({
  FinancialTransactionId: z.number().int(),
  FinancialLineId: z.number().int(),
  FiscalYear: z.number().int(),
  TransactionDate: z.string(),
  Reference: z.string().nullable(),
  Description: z.string().nullable(),
  Amount: decimal,
  TaxRate: decimal,
  TransactionKind: z.enum(TRANSACTION_KINDS),
  CommitmentId: z.number().int().nullable(),
  PurchaseOrderRef: z.string().nullable(),
  SupplierId: z.number().int().nullable(),
  /** Whether the amount is money still expected rather than money already moved. */
  IsForecast: z.boolean().optional(),
  RowVer: rowVerSchema,
});

export interface TransactionDto {
  id: number;
  lineId: number;
  fiscalYear: number;
  date: string;
  reference: string | null;
  description: string | null;
  amount: string;
  taxRate: string;
  kind: TransactionKind;
  /** The purchase order an invoice draws down. */
  commitmentId: number | null;
  purchaseOrderRef: string | null;
  supplierId: number | null;
  /** True when the amount is still expected rather than already moved. */
  isForecast: boolean;
  rowVer: number;
}

/** One of the project's management stages, as a budget line's stage picker offers it. */
export interface StageOptionDto {
  id: number;
  number: number;
  name: string;
}

const stageOptionRowSchema = z.object({
  StageId: z.number().int(),
  StageNumber: z.coerce.number().int(),
  Name: z.string(),
});

export const supplierOptionRowSchema = z.object({
  SupplierId: z.number().int(),
  SupplierName: z.string().nullable(),
  ContractStartDate: z.string().nullable(),
  ContractEndDate: z.string().nullable(),
  IsDeleted: z.boolean(),
});

/** A project supplier a line or transaction may name; a deleted one only while something names it. */
export interface SupplierOptionDto {
  id: number;
  name: string;
  contractStart: string | null;
  contractEnd: string | null;
  isDeleted: boolean;
}

export interface SheetDto {
  financial: FinancialDto;
  profiles: TaxProfileDto[];
  lines: LineDto[];
  transactions: TransactionDto[];
  /** The document checklist in its order (ADR-0030). */
  documents: DocumentDto[];
  /** Attachments of those documents, by document id. */
  documentFiles: Record<number, AttachmentRow[]>;
  /** The project's suppliers (none when suppliers are hidden from the reader). */
  suppliers: SupplierOptionDto[];
  /** The project's management stages; empty when it is not run in stages. */
  stages: StageOptionDto[];
}

export function toSheetDto(sets: unknown[][]): SheetDto {
  const [
    financialRows = [],
    profileRows = [],
    lineRows = [],
    amountRows = [],
    transactionRows = [],
    documentRows = [],
    documentFileRows = [],
    supplierRows = [],
    stageRows = [],
  ] = sets;
  const amounts = new Map<number, Record<number, string>>();
  for (const raw of amountRows) {
    const a = amountRowSchema.parse(raw);
    const forLine = amounts.get(a.FinancialLineId) ?? {};
    forLine[a.FiscalYear] = money(a.Amount);
    amounts.set(a.FinancialLineId, forLine);
  }
  return {
    financial: toFinancialDto(financialRowSchema.parse(financialRows[0])),
    profiles: profileRows.map((raw) => {
      const p = taxProfileRowSchema.parse(raw);
      return {
        id: p.FinancialTaxProfileId,
        name: p.Name,
        rate: fraction(p.Rate),
        steps: stepsJson
          .parse(JSON.parse(p.Steps))
          .map((s) => ({ fromFiscalYear: s.fromFiscalYear, rate: fraction(s.rate) })),
      };
    }),
    lines: lineRows.map((raw) => {
      const l = sheetLineRowSchema.parse(raw);
      return {
        id: l.FinancialLineId,
        section: l.Section,
        description: l.Description,
        costCategory: l.CostCategory,
        fundingSource: l.FundingSource,
        supplier: l.Supplier,
        glAccount: l.GlAccount,
        taxProfileId: l.FinancialTaxProfileId,
        isRecurrent: l.IsRecurrent,
        comments: l.Comments,
        supplierId: l.SupplierId,
        keyDeliverableId: l.KeyDeliverableId,
        wbsBudget: l.WbsBudget === null ? null : money(l.WbsBudget),
        amounts: amounts.get(l.FinancialLineId) ?? {},
        stageId: l.StageId ?? null,
        rowVer: l.RowVer,
      };
    }),
    transactions: transactionRows.map((raw) => {
      const t = transactionRowSchema.parse(raw);
      return {
        id: t.FinancialTransactionId,
        lineId: t.FinancialLineId,
        fiscalYear: t.FiscalYear,
        date: t.TransactionDate,
        reference: t.Reference,
        description: t.Description,
        amount: money(t.Amount),
        taxRate: fraction(t.TaxRate),
        kind: t.TransactionKind,
        commitmentId: t.CommitmentId,
        purchaseOrderRef: t.PurchaseOrderRef,
        supplierId: t.SupplierId,
        isForecast: t.IsForecast ?? false,
        rowVer: t.RowVer,
      };
    }),
    documents: documentRows.map(toDocumentDto),
    documentFiles: toDocumentFiles(documentFileRows),
    suppliers: supplierRows.map((raw) => {
      const s = supplierOptionRowSchema.parse(raw);
      return {
        id: s.SupplierId,
        name: s.SupplierName?.trim() || `#${s.SupplierId}`,
        contractStart: s.ContractStartDate,
        contractEnd: s.ContractEndDate,
        isDeleted: s.IsDeleted,
      };
    }),
    stages: stageRows.map((raw) => {
      const s = stageOptionRowSchema.parse(raw);
      return { id: s.StageId, number: s.StageNumber, name: s.Name };
    }),
  };
}

/** Shapes the seven bulk result sets returned by usp_Financial_ExportProject into per-financial sheets. */
export function toExportSheets(sets: unknown[][]): SheetDto[] {
  const [
    financialRows = [],
    profileRows = [],
    lineRows = [],
    amountRows = [],
    transactionRows = [],
    documentRows = [],
    supplierRows = [],
  ] = sets;

  const suppliers: SupplierOptionDto[] = supplierRows.map((raw) => {
    const s = supplierOptionRowSchema.parse(raw);
    return {
      id: s.SupplierId,
      name: s.SupplierName?.trim() || `#${s.SupplierId}`,
      contractStart: s.ContractStartDate,
      contractEnd: s.ContractEndDate,
      isDeleted: s.IsDeleted,
    };
  });

  const amountsByLine = new Map<number, Record<number, string>>();
  for (const raw of amountRows) {
    const a = amountRowSchema.extend({ FinancialId: z.number().int() }).parse(raw);
    const forLine = amountsByLine.get(a.FinancialLineId) ?? {};
    forLine[a.FiscalYear] = money(a.Amount);
    amountsByLine.set(a.FinancialLineId, forLine);
  }

  const groupByFinancial = <T extends { FinancialId: number }, V>(
    rows: unknown[],
    schema: z.ZodType<T>,
    map: (row: T) => V,
  ): Map<number, V[]> => {
    const grouped = new Map<number, V[]>();
    for (const raw of rows) {
      const parsed = schema.parse(raw);
      const list = grouped.get(parsed.FinancialId) ?? [];
      list.push(map(parsed));
      grouped.set(parsed.FinancialId, list);
    }
    return grouped;
  };

  const profilesByFin = groupByFinancial(
    profileRows,
    taxProfileRowSchema.extend({ FinancialId: z.number().int() }),
    (p) => ({
      id: p.FinancialTaxProfileId,
      name: p.Name,
      rate: fraction(p.Rate),
      steps: stepsJson
        .parse(JSON.parse(p.Steps))
        .map((s) => ({ fromFiscalYear: s.fromFiscalYear, rate: fraction(s.rate) })),
    }),
  );

  const linesByFin = groupByFinancial(
    lineRows,
    sheetLineRowSchema.extend({ FinancialId: z.number().int() }),
    (l) => ({
      id: l.FinancialLineId,
      section: l.Section,
      description: l.Description,
      costCategory: l.CostCategory,
      fundingSource: l.FundingSource,
      supplier: l.Supplier,
      glAccount: l.GlAccount,
      taxProfileId: l.FinancialTaxProfileId,
      isRecurrent: l.IsRecurrent,
      comments: l.Comments,
      supplierId: l.SupplierId,
      keyDeliverableId: l.KeyDeliverableId,
      wbsBudget: l.WbsBudget === null ? null : money(l.WbsBudget),
      amounts: amountsByLine.get(l.FinancialLineId) ?? {},
      stageId: l.StageId ?? null,
      rowVer: l.RowVer,
    }),
  );

  const txByFin = groupByFinancial(
    transactionRows,
    transactionRowSchema.extend({ FinancialId: z.number().int() }),
    (t) => ({
      id: t.FinancialTransactionId,
      lineId: t.FinancialLineId,
      fiscalYear: t.FiscalYear,
      date: t.TransactionDate,
      reference: t.Reference,
      description: t.Description,
      amount: money(t.Amount),
      taxRate: fraction(t.TaxRate),
      kind: t.TransactionKind,
      commitmentId: t.CommitmentId,
      purchaseOrderRef: t.PurchaseOrderRef,
      supplierId: t.SupplierId,
      isForecast: t.IsForecast ?? false,
      rowVer: t.RowVer,
    }),
  );

  const docsByFin = groupByFinancial(documentRows, savedDocumentRowSchema, (d) => toDocumentDto(d));

  return financialRows.map((raw) => {
    const financial = toFinancialDto(financialRowSchema.parse(raw));
    return {
      financial,
      profiles: profilesByFin.get(financial.id) ?? [],
      lines: linesByFin.get(financial.id) ?? [],
      transactions: txByFin.get(financial.id) ?? [],
      documents: docsByFin.get(financial.id) ?? [],
      documentFiles: {},
      suppliers,
      stages: [],
    };
  });
}

// ── Inputs ───────────────────────────────────────────────────────────────────

const id = z.coerce.number().int().positive();

/** An id that may be left blank: "" and null mean none (checked before coercion, which reads "" as 0). */
const optionalId = z
  .union([z.literal(""), z.null(), id])
  .optional()
  .transform((v) => (typeof v === "number" ? v : null));

export const createFinancialInput = z.object({
  projectId: id,
  title: z.string().trim().min(1, M.titleRequired).max(150),
  templateId: optionalId,
  firstFiscalYear: fiscalYearSchema,
});

export type CreateFinancialInput = z.input<typeof createFinancialInput>;

export const updateFinancialInput = z.object({
  financialId: id,
  title: z.string().trim().min(1, M.titleRequired).max(150),
  projectNumber: z
    .union([z.literal(""), z.null(), z.coerce.number().int().nonnegative().max(2147483647)])
    .optional()
    .transform((v) => (typeof v === "number" ? v : null)),
  acquisition: optionalText(255),
  glGrandLivre: optionalText(255),
  budgetEnvelope: optionalText(255),
  budget: optionalBudgetAmountText,
  budgetIncludesTax: z.boolean().default(true),
  spendBy: optionalText(255),
  recurrentFees: optionalBudgetAmountText,
  contractTimeframe: optionalText(255),
  firstFiscalYear: fiscalYearSchema,
  horizonYears: horizonSchema,
  startMonth: startMonthSchema,
  escalationRate: percentText,
  flagThresholdRate: percentText,
  costCategories: labelListSchema,
  fundingSources: labelListSchema,
  currency: currencySchema,
  rowVer: rowVerSchema,
});

export type UpdateFinancialInput = z.input<typeof updateFinancialInput>;

export const setTaxProfilesInput = z.object({
  financialId: id,
  profiles: z
    .array(
      z.object({
        id: optionalId,
        name: z.string().trim().min(1, M.profileName).max(100),
        rate: percentText,
        steps: z
          .array(z.object({ fromFiscalYear: fiscalYearSchema, rate: percentText }))
          .max(10)
          .default([])
          .refine(
            (steps) => new Set(steps.map((s) => s.fromFiscalYear)).size === steps.length,
            M.stepYearDuplicate,
          ),
      }),
    )
    .max(20)
    .refine((list) => new Set(list.map((p) => p.name)).size === list.length, M.profilesDuplicate),
  rowVer: rowVerSchema,
});

export type SetTaxProfilesInput = z.input<typeof setTaxProfilesInput>;

export const deleteFinancialInput = z.object({ financialId: id, rowVer: rowVerSchema });

const lineFields = {
  section: sectionSchema,
  description: z.string().trim().min(1, M.descriptionRequired).max(255),
  costCategory: optionalText(150),
  fundingSource: optionalText(150),
  supplier: optionalText(255),
  supplierId: optionalId,
  glAccount: optionalText(100),
  taxProfileId: optionalId,
  isRecurrent: z.boolean().default(false),
  comments: optionalText(1000),
  amounts: z
    .array(z.object({ fiscalYear: fiscalYearSchema, amount: budgetAmountText }))
    .max(7)
    .refine((list) => new Set(list.map((a) => a.fiscalYear)).size === list.length, M.yearOutside),
};

export const createLineInput = z.object({ financialId: id, ...lineFields });
export type CreateLineInput = z.input<typeof createLineInput>;

export const updateLineInput = z.object({ lineId: id, ...lineFields, rowVer: rowVerSchema });
export type UpdateLineInput = z.input<typeof updateLineInput>;

export const deleteLineInput = z.object({ lineId: id, rowVer: rowVerSchema });

export const importWbsInput = z.object({ financialId: id });

export const importWbsResultSchema = z.object({
  Added: z.number().int().nonnegative(),
  AlreadyThere: z.number().int().nonnegative(),
});

export const syncWbsInput = z.object({ financialId: id });

export const syncWbsResultSchema = z.object({
  Updated: z.number().int().nonnegative(),
  Unchanged: z.number().int().nonnegative(),
  Skipped: z.number().int().nonnegative(),
});

export const moveLineInput = z.object({
  lineId: id,
  direction: z.enum(["up", "down"]),
  rowVer: rowVerSchema,
});

const transactionFields = {
  lineId: id,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, M.date),
  fiscalYear: z
    .union([z.literal(""), z.null(), fiscalYearSchema])
    .optional()
    .transform((v) => (typeof v === "number" ? v : null)),
  reference: optionalText(100),
  description: optionalText(255),
  amount: transactionAmountText,
  kind: z.enum(TRANSACTION_KINDS).default("actual"),
  commitmentId: optionalId,
  purchaseOrderRef: optionalText(100),
  supplierId: optionalId,
  // A checkbox reaches the server as "" or "on", a select as "" or "true"; the text is read by
  // hand because z.coerce.boolean would read the string "false" as true.
  isForecast: z
    .union([
      z.boolean(),
      z.literal(""),
      z.literal("on"),
      z.literal("true"),
      z.literal("false"),
      z.null(),
    ])
    .optional()
    .transform((v) => v === true || v === "true" || v === "on"),
};

/** A purchase order is a positive amount, draws down nothing and is never still expected; the procs
 *  check the same. */
function purchaseOrderRules(
  t: { kind: TransactionKind; amount: string; commitmentId: number | null; isForecast: boolean },
  ctx: z.RefinementCtx,
) {
  if (t.kind !== "committed") return;
  if ((parseMoney(t.amount) ?? 0n) <= 0n)
    ctx.addIssue({ code: "custom", path: ["amount"], message: FC.purchaseOrderPositive });
  if (t.commitmentId !== null)
    ctx.addIssue({ code: "custom", path: ["commitmentId"], message: FC.purchaseOrderNoDrawdown });
  if (t.isForecast)
    ctx.addIssue({ code: "custom", path: ["isForecast"], message: FC.purchaseOrderNotExpected });
}

export const createTransactionInput = z.object(transactionFields).superRefine(purchaseOrderRules);
export type CreateTransactionInput = z.input<typeof createTransactionInput>;

export const updateTransactionInput = z
  .object({
    transactionId: id,
    ...transactionFields,
    rowVer: rowVerSchema,
  })
  .superRefine(purchaseOrderRules);
export type UpdateTransactionInput = z.input<typeof updateTransactionInput>;

export const deleteTransactionInput = z.object({ transactionId: id, rowVer: rowVerSchema });

/** Placing a budget line in a management stage, or taking it out of one (migration 123). */
export const setLineStageInput = z.object({
  lineId: id,
  stageId: optionalId,
  rowVer: rowVerSchema,
});
export type SetLineStageInput = z.input<typeof setLineStageInput>;
