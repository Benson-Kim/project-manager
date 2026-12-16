import type { z } from "zod";
import { execProc, execProcSets } from "@/lib/db";
import { DEFAULT_PAGE_SIZE, toProcListParams, type ListParams } from "@/lib/list-params";
import {
  financialListRowSchema,
  financialRowSchema,
  importWbsResultSchema,
  savedLineRowSchema,
  syncWbsResultSchema,
  toExportSheets,
  toFinancialDto,
  toSheetDto,
  transactionRowSchema,
  type createFinancialInput,
  type createLineInput,
  type createTransactionInput,
  type FinancialDto,
  type FinancialListRow,
  type setLineStageInput,
  type setTaxProfilesInput,
  type SheetDto,
  type updateFinancialInput,
  type updateLineInput,
  type updateTransactionInput,
} from "../schemas/financial";
import {
  charterEstimateRowSchema,
  toEvmSnapshotDto,
  toReconciliationSets,
  type EvmSnapshotDto,
} from "../schemas/control";
import { reconcile, type Reconciliation } from "../calc/reconciliation";

/**
 * Project financials (ADR-0029) — stored procedures only. Every write resolves
 * the project from the row it touches inside the proc; callers never pass a
 * project for a line or a transaction. Amounts and rates go to SQL as the
 * canonical text the schemas produce: writes take the actions' parsed input
 * (the transforms are not idempotent, so nothing parses twice).
 */

export async function listFinancials(
  params: ListParams,
  actorUserId: number,
  projectId: number | null = null,
  pageSize: number = DEFAULT_PAGE_SIZE,
): Promise<FinancialListRow[]> {
  const rows = await execProc<FinancialListRow>("usp_Financial_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
    ...toProcListParams(params, pageSize),
  });
  return rows.map((r) => financialListRowSchema.parse(r));
}

export async function getFinancialSheet(
  financialId: number,
  actorUserId: number,
): Promise<SheetDto> {
  const sets = await execProcSets("usp_Financial_GetSheet", {
    FinancialId: financialId,
    ActorUserId: actorUserId,
  });
  return toSheetDto(sets);
}

export async function exportProjectSheets(
  projectId: number,
  actorUserId: number,
): Promise<SheetDto[]> {
  const sets = await execProcSets("usp_Financial_ExportProject", {
    ProjectId: projectId,
    ActorUserId: actorUserId,
  });
  return toExportSheets(sets);
}

export async function createFinancial(
  parsed: z.output<typeof createFinancialInput>,
  actorUserId: number,
  today?: Date | null,
): Promise<FinancialDto> {
  const rows = await execProc("usp_Financial_Create", {
    ProjectId: parsed.projectId,
    Title: parsed.title,
    FinancialTemplateId: parsed.templateId,
    FirstFiscalYear: parsed.firstFiscalYear,
    ...(today ? { Today: today } : {}),
    ActorUserId: actorUserId,
  });
  return toFinancialDto(financialRowSchema.parse(rows[0]));
}

export async function updateFinancial(
  p: z.output<typeof updateFinancialInput>,
  actorUserId: number,
): Promise<FinancialDto> {
  const rows = await execProc("usp_Financial_Update", {
    FinancialId: p.financialId,
    Title: p.title,
    ProjectNumber: p.projectNumber,
    Acquisition: p.acquisition,
    GlGrandLivre: p.glGrandLivre,
    BudgetEnvelope: p.budgetEnvelope,
    Budget: p.budget,
    BudgetIncludesTax: p.budgetIncludesTax,
    SpendBy: p.spendBy,
    RecurrentFees: p.recurrentFees,
    ContractTimeframe: p.contractTimeframe,
    FirstFiscalYear: p.firstFiscalYear,
    HorizonYears: p.horizonYears,
    FiscalYearStartMonth: p.startMonth,
    EscalationRate: p.escalationRate,
    FlagThresholdRate: p.flagThresholdRate,
    CostCategories: JSON.stringify(p.costCategories),
    FundingSources: JSON.stringify(p.fundingSources),
    CurrencyCode: p.currency,
    RowVer: p.rowVer,
    ActorUserId: actorUserId,
  });
  return toFinancialDto(financialRowSchema.parse(rows[0]));
}

export async function setTaxProfiles(
  p: z.output<typeof setTaxProfilesInput>,
  actorUserId: number,
): Promise<FinancialDto> {
  const rows = await execProc("usp_FinancialTaxProfile_Set", {
    FinancialId: p.financialId,
    ProfilesJson: JSON.stringify(
      p.profiles.map(({ id, name, rate, steps }) => ({
        id,
        name,
        rate,
        steps: steps.map(({ fromFiscalYear, rate: stepRate }) => ({
          fromFiscalYear,
          rate: stepRate,
        })),
      })),
    ),
    RowVer: p.rowVer,
    ActorUserId: actorUserId,
  });
  return toFinancialDto(financialRowSchema.parse(rows[0]));
}

export async function deleteFinancial(
  financialId: number,
  rowVer: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_Financial_Delete", {
    FinancialId: financialId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
}

type LineFields = Omit<z.output<typeof createLineInput>, "financialId">;

function lineParams(p: LineFields) {
  return {
    Section: p.section,
    Description: p.description,
    CostCategory: p.costCategory,
    FundingSource: p.fundingSource,
    Supplier: p.supplier,
    SupplierId: p.supplierId,
    GlAccount: p.glAccount,
    FinancialTaxProfileId: p.taxProfileId,
    IsRecurrent: p.isRecurrent,
    Comments: p.comments,
    AmountsJson: JSON.stringify(
      p.amounts.map(({ fiscalYear, amount }) => ({ fiscalYear, amount })),
    ),
  };
}

export async function createLine(p: z.output<typeof createLineInput>, actorUserId: number) {
  const rows = await execProc("usp_FinancialLine_Create", {
    FinancialId: p.financialId,
    ...lineParams(p),
    ActorUserId: actorUserId,
  });
  return savedLineRowSchema.parse(rows[0]);
}

export async function importWbs(financialId: number, actorUserId: number) {
  const rows = await execProc("usp_FinancialLine_ImportWbs", {
    FinancialId: financialId,
    ActorUserId: actorUserId,
  });
  const r = importWbsResultSchema.parse(rows[0]);
  return { added: r.Added, alreadyThere: r.AlreadyThere };
}

/** Brings the financial's WBS-linked lines back to their items' budgets (explicit, audited). */
export async function syncLinesFromWbs(financialId: number, actorUserId: number) {
  const rows = await execProc("usp_FinancialLine_SyncFromWbs", {
    FinancialId: financialId,
    ActorUserId: actorUserId,
  });
  const r = syncWbsResultSchema.parse(rows[0]);
  return { updated: r.Updated, unchanged: r.Unchanged, skipped: r.Skipped };
}

/** The charter, WBS and financial figures side by side; null when the project is gone. */
export async function getReconciliation(
  projectId: number,
  actorUserId: number,
): Promise<Reconciliation | null> {
  const sets = await execProcSets("usp_Financial_GetReconciliation", {
    ProjectId: projectId,
    ActorUserId: actorUserId,
  });
  const parsed = toReconciliationSets(sets);
  return parsed ? reconcile(parsed) : null;
}

/** Sets the charter's cost estimate on its own; the amount is decimal text. */
export async function setCharterEstimate(
  projectId: number,
  financingCost: string,
  rowVer: number,
  actorUserId: number,
) {
  const rows = await execProc("usp_Project_SetCharterEstimate", {
    ProjectId: projectId,
    FinancingCost: financingCost,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
  return charterEstimateRowSchema.parse(rows[0]);
}

/** The project's earned value on a day ("YYYY-MM-DD"), from live data. */
export async function getEvmSnapshot(
  projectId: number,
  asOf: string,
  actorUserId: number,
): Promise<EvmSnapshotDto | null> {
  const sets = await execProcSets("usp_Financial_GetEvmSnapshot", {
    ProjectId: projectId,
    AsOfDate: asOf,
    ActorUserId: actorUserId,
  });
  return toEvmSnapshotDto(sets);
}

export async function updateLine(p: z.output<typeof updateLineInput>, actorUserId: number) {
  const rows = await execProc("usp_FinancialLine_Update", {
    FinancialLineId: p.lineId,
    ...lineParams(p),
    RowVer: p.rowVer,
    ActorUserId: actorUserId,
  });
  return savedLineRowSchema.parse(rows[0]);
}

export async function moveLine(
  lineId: number,
  direction: "up" | "down",
  rowVer: number,
  actorUserId: number,
) {
  const rows = await execProc("usp_FinancialLine_Move", {
    FinancialLineId: lineId,
    Direction: direction,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
  return savedLineRowSchema.parse(rows[0]);
}

export async function deleteLine(
  lineId: number,
  rowVer: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_FinancialLine_Delete", {
    FinancialLineId: lineId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
}

function transactionParams(p: z.output<typeof createTransactionInput>) {
  return {
    FinancialLineId: p.lineId,
    TransactionDate: p.date,
    FiscalYear: p.fiscalYear,
    Reference: p.reference,
    Description: p.description,
    Amount: p.amount,
    TransactionKind: p.kind,
    CommitmentId: p.commitmentId,
    PurchaseOrderRef: p.purchaseOrderRef,
    SupplierId: p.supplierId,
    IsForecast: p.isForecast,
  };
}

/** Place a budget line in a management stage, or take it out of one. */
export async function setLineStage(p: z.output<typeof setLineStageInput>, actorUserId: number) {
  const rows = await execProc("usp_FinancialLine_SetStage", {
    FinancialLineId: p.lineId,
    StageId: p.stageId,
    RowVer: p.rowVer,
    ActorUserId: actorUserId,
  });
  return savedLineRowSchema.parse(rows[0]);
}

export async function createTransaction(
  p: z.output<typeof createTransactionInput>,
  actorUserId: number,
) {
  const rows = await execProc("usp_FinancialTransaction_Create", {
    ...transactionParams(p),
    ActorUserId: actorUserId,
  });
  return transactionRowSchema.parse(rows[0]);
}

export async function updateTransaction(
  p: z.output<typeof updateTransactionInput>,
  actorUserId: number,
) {
  const rows = await execProc("usp_FinancialTransaction_Update", {
    FinancialTransactionId: p.transactionId,
    ...transactionParams(p),
    RowVer: p.rowVer,
    ActorUserId: actorUserId,
  });
  return transactionRowSchema.parse(rows[0]);
}

export async function deleteTransaction(
  transactionId: number,
  rowVer: number,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_FinancialTransaction_Delete", {
    FinancialTransactionId: transactionId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
}
