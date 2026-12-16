"use server";

import { action } from "@/lib/action";
import { AppError } from "@/lib/errors";
import { messages } from "@/lib/messages";
import { viewerTodayDate } from "@/lib/viewer-day";
import { charterEstimateFrom } from "../calc/reconciliation";
import {
  createFinancial,
  createLine,
  createTransaction,
  deleteFinancial,
  deleteLine,
  deleteTransaction,
  getReconciliation,
  importWbs,
  moveLine,
  setCharterEstimate,
  syncLinesFromWbs,
  setLineStage,
  setTaxProfiles,
  updateFinancial,
  updateLine,
  updateTransaction,
} from "../repository/financials";
import {
  copyDocumentsFromTemplate,
  createDocument,
  deleteDocument,
  moveDocument,
  updateDocument,
} from "../repository/documents";
import { saveProjectMathState } from "../repository/project-math-state";
import { deleteTemplate, saveTemplate } from "../repository/templates";
import {
  copyDocumentsInput,
  createDocumentInput,
  deleteDocumentInput,
  moveDocumentInput,
  updateDocumentInput,
} from "../schemas/documents";
import {
  createFinancialInput,
  createLineInput,
  importWbsInput,
  createTransactionInput,
  deleteFinancialInput,
  deleteLineInput,
  deleteTransactionInput,
  moveLineInput,
  setLineStageInput,
  setTaxProfilesInput,
  updateFinancialInput,
  updateLineInput,
  updateTransactionInput,
  syncWbsInput,
} from "../schemas/financial";
import { setCharterEstimateInput } from "../schemas/control";
import { saveProjectMathStateInput } from "../schemas/project-math-state";
import { deleteTemplateInput, saveTemplateInput } from "../schemas/template";

/**
 * Financials calculator actions (ADR-0029). Project financials: Viewers read,
 * Managers write (not a Contributor module), and a Manager can grant or revoke
 * create / update / delete per person (ADR-0024) — all enforced in the procs
 * (FORBIDDEN_ROW). Tax profiles and invoices are their own section,
 * "financial-tax-invoices", so a grant to edit budget lines never includes
 * re-rating taxes or changing what was spent. Templates: Admins only, in the
 * action and again in the proc.
 * Writes return ids and stamps only; pages refresh to read the sheet again.
 */

export const saveTemplateAction = action({
  name: "financial-templates.save",
  schema: saveTemplateInput,
  permission: "admin:financial-templates",
  revalidate: ["/settings/financial-templates"],
  handler: async (input, ctx) => {
    const saved = await saveTemplate(input, ctx.session.userId);
    return { templateId: saved.id, rowVer: saved.rowVer };
  },
});

export const deleteTemplateAction = action({
  name: "financial-templates.delete",
  schema: deleteTemplateInput,
  permission: "admin:financial-templates",
  revalidate: ["/settings/financial-templates"],
  handler: async (input, ctx) => {
    await deleteTemplate(input.templateId, input.rowVer, ctx.session.userId);
    return { templateId: input.templateId };
  },
});

export const createFinancialAction = action({
  name: "financials.create",
  schema: createFinancialInput,
  permission: "financials:create",
  handler: async (input, ctx) => {
    const created = await createFinancial(input, ctx.session.userId, await viewerTodayDate());
    return { financialId: created.id, projectId: created.projectId };
  },
});

export const updateFinancialAction = action({
  name: "financials.update",
  schema: updateFinancialInput,
  permission: "financials:update",
  handler: async (input, ctx) => {
    const saved = await updateFinancial(input, ctx.session.userId);
    return { financialId: saved.id, rowVer: saved.rowVer };
  },
});

export const setTaxProfilesAction = action({
  name: "financials.setTaxProfiles",
  schema: setTaxProfilesInput,
  permission: "financial-tax-invoices:update",
  handler: async (input, ctx) => {
    const saved = await setTaxProfiles(input, ctx.session.userId);
    return { financialId: saved.id, rowVer: saved.rowVer };
  },
});

export const deleteFinancialAction = action({
  name: "financials.delete",
  schema: deleteFinancialInput,
  permission: "financials:delete",
  handler: async (input, ctx) => {
    await deleteFinancial(input.financialId, input.rowVer, ctx.session.userId);
    return { financialId: input.financialId };
  },
});

export const createLineAction = action({
  name: "financials.createLine",
  schema: createLineInput,
  permission: "financials:create",
  handler: async (input, ctx) => {
    const saved = await createLine(input, ctx.session.userId);
    return { lineId: saved.FinancialLineId, rowVer: saved.RowVer };
  },
});

export const importWbsAction = action({
  name: "financials.importWbs",
  schema: importWbsInput,
  permission: "financials:create",
  handler: async (input, ctx) => importWbs(input.financialId, ctx.session.userId),
});

export const updateLineAction = action({
  name: "financials.updateLine",
  schema: updateLineInput,
  permission: "financials:update",
  handler: async (input, ctx) => {
    const saved = await updateLine(input, ctx.session.userId);
    return { lineId: saved.FinancialLineId, rowVer: saved.RowVer };
  },
});

export const moveLineAction = action({
  name: "financials.moveLine",
  schema: moveLineInput,
  permission: "financials:update",
  handler: async (input, ctx) => {
    const saved = await moveLine(input.lineId, input.direction, input.rowVer, ctx.session.userId);
    return { lineId: saved.FinancialLineId, rowVer: saved.RowVer };
  },
});

export const deleteLineAction = action({
  name: "financials.deleteLine",
  schema: deleteLineInput,
  permission: "financials:delete",
  handler: async (input, ctx) => {
    await deleteLine(input.lineId, input.rowVer, ctx.session.userId);
    return { lineId: input.lineId };
  },
});

export const setLineStageAction = action({
  name: "financials.setLineStage",
  schema: setLineStageInput,
  permission: "financials:update",
  handler: async (input, ctx) => {
    const saved = await setLineStage(input, ctx.session.userId);
    return { lineId: saved.FinancialLineId, rowVer: saved.RowVer };
  },
});

export const createTransactionAction = action({
  name: "financials.createTransaction",
  schema: createTransactionInput,
  permission: "financial-tax-invoices:create",
  handler: async (input, ctx) => {
    const saved = await createTransaction(input, ctx.session.userId);
    return { transactionId: saved.FinancialTransactionId, rowVer: saved.RowVer };
  },
});

export const updateTransactionAction = action({
  name: "financials.updateTransaction",
  schema: updateTransactionInput,
  permission: "financial-tax-invoices:update",
  handler: async (input, ctx) => {
    const saved = await updateTransaction(input, ctx.session.userId);
    return { transactionId: saved.FinancialTransactionId, rowVer: saved.RowVer };
  },
});

export const deleteTransactionAction = action({
  name: "financials.deleteTransaction",
  schema: deleteTransactionInput,
  permission: "financial-tax-invoices:delete",
  handler: async (input, ctx) => {
    await deleteTransaction(input.transactionId, input.rowVer, ctx.session.userId);
    return { transactionId: input.transactionId };
  },
});

export const createDocumentAction = action({
  name: "financials.createDocument",
  schema: createDocumentInput,
  permission: "financials:create",
  handler: async (input, ctx) => {
    const saved = await createDocument(input, ctx.session.userId);
    return { documentId: saved.FinancialDocumentId, rowVer: saved.RowVer };
  },
});

export const updateDocumentAction = action({
  name: "financials.updateDocument",
  schema: updateDocumentInput,
  permission: "financials:update",
  handler: async (input, ctx) => {
    const saved = await updateDocument(input, ctx.session.userId);
    return { documentId: saved.FinancialDocumentId, rowVer: saved.RowVer };
  },
});

export const moveDocumentAction = action({
  name: "financials.moveDocument",
  schema: moveDocumentInput,
  permission: "financials:update",
  handler: async (input, ctx) => {
    const saved = await moveDocument(
      input.documentId,
      input.direction,
      input.rowVer,
      ctx.session.userId,
    );
    return { documentId: saved.FinancialDocumentId, rowVer: saved.RowVer };
  },
});

export const deleteDocumentAction = action({
  name: "financials.deleteDocument",
  schema: deleteDocumentInput,
  permission: "financials:delete",
  handler: async (input, ctx) => {
    await deleteDocument(input.documentId, input.rowVer, ctx.session.userId);
    return { documentId: input.documentId };
  },
});

export const copyDocumentsAction = action({
  name: "financials.copyDocuments",
  schema: copyDocumentsInput,
  permission: "financials:create",
  handler: async (input, ctx) => {
    const added = await copyDocumentsFromTemplate(input, ctx.session.userId);
    return { financialId: input.financialId, added };
  },
});

export const syncLinesFromWbsAction = action({
  name: "financials.syncLinesFromWbs",
  schema: syncWbsInput,
  permission: "financials:update",
  handler: async (input, ctx) => syncLinesFromWbs(input.financialId, ctx.session.userId),
});

/**
 * Copies the planned, authorised or WBS total into the charter's estimate. The amount is read
 * again here, never taken from the browser, and is refused when the figure is unknown or the
 * financials use several currencies. The charter's own version guards a stale card (409).
 */
export const setCharterEstimateAction = action({
  name: "financials.setCharterEstimate",
  schema: setCharterEstimateInput,
  permission: "projects:update",
  handler: async (input, ctx) => {
    const reconciliation = await getReconciliation(input.projectId, ctx.session.userId);
    if (!reconciliation) throw new AppError("NOT_FOUND", "Project not found");
    const amount = charterEstimateFrom(reconciliation, input.source);
    if (amount === null) throw new AppError("VALIDATION", messages.financialControl.drift.noFigure);
    const saved = await setCharterEstimate(
      input.projectId,
      amount,
      input.rowVer,
      ctx.session.userId,
    );
    return { projectId: saved.ProjectId, rowVer: saved.RowVer };
  },
});

export const saveProjectMathStateAction = action({
  name: "financials.projectMath.save",
  schema: saveProjectMathStateInput,
  permission: "financials:update",
  handler: async (input, ctx) => ({
    rowVer: await saveProjectMathState(input, ctx.session.userId),
  }),
});
