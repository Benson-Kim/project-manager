"use server";

import { z } from "zod";
import { action } from "@/lib/action";
import { AppError } from "@/lib/errors";
import {
  applyPrince2Presets,
  setProjectGovernanceMode,
  updateGovernanceSettings,
} from "../repository/governance-settings";
import { healthAnswer } from "../components/health-answer";
import { getProjectHealthSummary, listHealthCauses } from "../repository/portfolio-health";
import { createLesson, deleteLesson, updateLesson } from "../repository/lessons";
import {
  createProductDescription,
  deleteProductDescription,
  updateProductDescription,
} from "../repository/product-descriptions";
import {
  approveQualityRecord,
  createFollowOnAction,
  createProjectBenefit,
  createQualityRecord,
  deleteFollowOnAction,
  deleteProjectBenefit,
  deleteQualityRecord,
  updateFollowOnAction,
  updateProjectBenefit,
  updateQualityRecord,
} from "../repository/quality-benefits";
import {
  authorizeStageGate,
  createProjectStage,
  deleteProjectStage,
  deleteTolerance,
  setTolerance,
  updateProjectStage,
} from "../repository/stages-tolerances";
import { listHealthCausesInput } from "../schemas/portfolio";
import { createLessonInput, deleteLessonInput, updateLessonInput } from "../schemas/lesson";
import {
  createProductDescriptionInput,
  deleteProductDescriptionInput,
  updateProductDescriptionInput,
} from "../schemas/product-description";
import { setProjectGovernanceModeInput, updateGovernanceSettingsInput } from "../schemas/settings";
import {
  approveQualityRecordInput,
  createFollowOnActionInput,
  createProjectBenefitInput,
  createQualityRecordInput,
  deleteFollowOnActionInput,
  deleteProjectBenefitInput,
  deleteQualityRecordInput,
  updateFollowOnActionInput,
  updateProjectBenefitInput,
  updateQualityRecordInput,
} from "../schemas/quality-benefits";
import {
  authorizeStageGateInput,
  createStageInput,
  deleteStageInput,
  deleteToleranceInput,
  setToleranceInput,
  updateStageInput,
} from "../schemas/stage-tolerance";
import { messages } from "@/lib/messages";
import { getProjectById } from "@/modules/projects/repository/projects";
import { qualityGatePassed, unmetCriteria } from "../domain/quality-criteria";
import { buildReportDraftFromRegisters } from "../domain/report-prefill";
import { gatherReportSources } from "../repository/report-sources";
import {
  createGovernanceReport,
  deleteGovernanceReport,
  finalizeGovernanceReport,
  getGovernanceReport,
  setReportApprovals,
  setReportDistribution,
  updateGovernanceReport,
} from "../repository/reports";
import {
  deleteReportInput,
  finalizeReportInput,
  reportTypesFor,
  setApprovalsInput,
  setDistributionInput,
  startReportInput,
  updateReportInput,
} from "../schemas/report";

/**
 * Governance server actions (ADR-0003). The workspace settings and the presets are gated on
 * `admin:governance`, which can() refuses to a User and each proc checks again; a project's mode
 * is gated on `projects:update`, the project's own Manager level, which usp_Project_AssertAccess
 * demands once more.
 */

export const updateGovernanceSettingsAction = action({
  name: "governance.updateSettings",
  schema: updateGovernanceSettingsInput,
  permission: "admin:governance",
  revalidate: ["/settings/governance"],
  handler: (input, ctx) => updateGovernanceSettings(input, ctx.session.userId),
});

export const applyPrince2PresetsAction = action({
  name: "governance.applyPresets",
  schema: z.object({}),
  permission: "admin:governance",
  revalidate: ["/settings/governance", "/projects/[id]"],
  handler: (_input, ctx) => applyPrince2Presets(ctx.session.userId),
});

export const setProjectGovernanceModeAction = action({
  name: "governance.setProjectMode",
  schema: setProjectGovernanceModeInput,
  permission: "projects:update",
  revalidate: ["/projects/[id]"],
  handler: (input, ctx) => setProjectGovernanceMode(input, ctx.session.userId),
});

/**
 * Stages and tolerances (migration 117). The module is not a Contributor write module, so
 * `governance:*` resolves to the project's Manager level; each proc asserts it again and a
 * per-person override in that project may widen or narrow it (ADR-0024).
 */
const STAGES_PAGE = "/projects/[id]/governance/stages";

export const createProjectStageAction = action({
  name: "governance.createStage",
  schema: createStageInput,
  permission: "governance:create",
  revalidate: [STAGES_PAGE],
  handler: (input, ctx) => createProjectStage(input, ctx.session.userId),
});

export const updateProjectStageAction = action({
  name: "governance.updateStage",
  schema: updateStageInput,
  permission: "governance:update",
  revalidate: [STAGES_PAGE],
  handler: (input, ctx) => updateProjectStage(input, ctx.session.userId),
});

export const authorizeStageGateAction = action({
  name: "governance.authorizeStageGate",
  schema: authorizeStageGateInput,
  permission: "governance:update",
  revalidate: [STAGES_PAGE],
  handler: (input, ctx) => authorizeStageGate(input, ctx.session.userId),
});

export const deleteProjectStageAction = action({
  name: "governance.deleteStage",
  schema: deleteStageInput,
  permission: "governance:delete",
  revalidate: [STAGES_PAGE],
  handler: (input, ctx) => deleteProjectStage(input, ctx.session.userId),
});

export const setToleranceAction = action({
  name: "governance.setTolerance",
  schema: setToleranceInput,
  permission: "governance:update",
  revalidate: [STAGES_PAGE],
  handler: (input, ctx) => setTolerance(input, ctx.session.userId),
});

export const deleteToleranceAction = action({
  name: "governance.deleteTolerance",
  schema: deleteToleranceInput,
  permission: "governance:delete",
  revalidate: [STAGES_PAGE],
  handler: (input, ctx) => deleteTolerance(input, ctx.session.userId),
});

/**
 * Quality records, benefits and follow-on actions (migration 119). Same gate as the stages: the
 * module is not a Contributor write module, so `governance:*` resolves to the project's Manager
 * level and each proc asserts it again. An approval is its own action, never an update.
 */
const QUALITY_PAGE = "/projects/[id]/governance/quality";
const BENEFITS_PAGE = "/projects/[id]/governance/benefits";

export const createQualityRecordAction = action({
  name: "governance.createQualityRecord",
  schema: createQualityRecordInput,
  permission: "governance:create",
  revalidate: [QUALITY_PAGE],
  handler: (input, ctx) => createQualityRecord(input, ctx.session.userId),
});

export const updateQualityRecordAction = action({
  name: "governance.updateQualityRecord",
  schema: updateQualityRecordInput,
  permission: "governance:update",
  revalidate: [QUALITY_PAGE],
  handler: (input, ctx) => updateQualityRecord(input, ctx.session.userId),
});

export const approveQualityRecordAction = action({
  name: "governance.approveQualityRecord",
  schema: approveQualityRecordInput,
  permission: "governance:update",
  revalidate: [QUALITY_PAGE],
  handler: (input, ctx) => approveQualityRecord(input, ctx.session.userId),
});

export const deleteQualityRecordAction = action({
  name: "governance.deleteQualityRecord",
  schema: deleteQualityRecordInput,
  permission: "governance:delete",
  revalidate: [QUALITY_PAGE],
  handler: (input, ctx) => deleteQualityRecord(input, ctx.session.userId),
});

/**
 * The product register (ADR-0094). Same gate as the quality register: `governance:*` resolves to
 * the project's Manager level and each proc asserts it again. The quality register and the
 * report drafts read the descriptions, so a change revalidates the quality page too.
 */
const PRODUCTS_PAGE = "/projects/[id]/governance/products";

export const createProductDescriptionAction = action({
  name: "governance.createProductDescription",
  schema: createProductDescriptionInput,
  permission: "governance:create",
  revalidate: [PRODUCTS_PAGE, QUALITY_PAGE],
  handler: (input, ctx) => createProductDescription(input, ctx.session.userId),
});

export const updateProductDescriptionAction = action({
  name: "governance.updateProductDescription",
  schema: updateProductDescriptionInput,
  permission: "governance:update",
  revalidate: [PRODUCTS_PAGE, QUALITY_PAGE],
  handler: (input, ctx) => updateProductDescription(input, ctx.session.userId),
});

export const deleteProductDescriptionAction = action({
  name: "governance.deleteProductDescription",
  schema: deleteProductDescriptionInput,
  permission: "governance:delete",
  revalidate: [PRODUCTS_PAGE, QUALITY_PAGE],
  handler: (input, ctx) => deleteProductDescription(input, ctx.session.userId),
});

export const createProjectBenefitAction = action({
  name: "governance.createBenefit",
  schema: createProjectBenefitInput,
  permission: "governance:create",
  revalidate: [BENEFITS_PAGE],
  handler: (input, ctx) => createProjectBenefit(input, ctx.session.userId),
});

export const updateProjectBenefitAction = action({
  name: "governance.updateBenefit",
  schema: updateProjectBenefitInput,
  permission: "governance:update",
  revalidate: [BENEFITS_PAGE],
  handler: (input, ctx) => updateProjectBenefit(input, ctx.session.userId),
});

export const deleteProjectBenefitAction = action({
  name: "governance.deleteBenefit",
  schema: deleteProjectBenefitInput,
  permission: "governance:delete",
  revalidate: [BENEFITS_PAGE],
  handler: (input, ctx) => deleteProjectBenefit(input, ctx.session.userId),
});

export const createFollowOnActionAction = action({
  name: "governance.createFollowOnAction",
  schema: createFollowOnActionInput,
  permission: "governance:create",
  revalidate: [BENEFITS_PAGE],
  handler: (input, ctx) => createFollowOnAction(input, ctx.session.userId),
});

export const updateFollowOnActionAction = action({
  name: "governance.updateFollowOnAction",
  schema: updateFollowOnActionInput,
  permission: "governance:update",
  revalidate: [BENEFITS_PAGE],
  handler: (input, ctx) => updateFollowOnAction(input, ctx.session.userId),
});

export const deleteFollowOnActionAction = action({
  name: "governance.deleteFollowOnAction",
  schema: deleteFollowOnActionInput,
  permission: "governance:delete",
  revalidate: [BENEFITS_PAGE],
  handler: (input, ctx) => deleteFollowOnAction(input, ctx.session.userId),
});

/**
 * The lessons log (migration 120). Same gate as the other governance registers: `governance:*`
 * resolves to the project's Manager level and each proc asserts it again.
 */
const LESSONS_PAGE = "/projects/[id]/governance/lessons";

export const createLessonAction = action({
  name: "governance.createLesson",
  schema: createLessonInput,
  permission: "governance:create",
  revalidate: [LESSONS_PAGE],
  handler: (input, ctx) => createLesson(input, ctx.session.userId),
});

export const updateLessonAction = action({
  name: "governance.updateLesson",
  schema: updateLessonInput,
  permission: "governance:update",
  revalidate: [LESSONS_PAGE],
  handler: (input, ctx) => updateLesson(input, ctx.session.userId),
});

export const deleteLessonAction = action({
  name: "governance.deleteLesson",
  schema: deleteLessonInput,
  permission: "governance:delete",
  revalidate: [LESSONS_PAGE],
  handler: (input, ctx) => deleteLesson(input, ctx.session.userId),
});

/**
 * Governance reports (migration 121). Same gate as the other governance registers. Releasing a
 * report as Final runs the quality criteria gate first and refuses while a criterion is unticked,
 * because that checklist is the method's own review of the document.
 */
const REPORTS_PAGE = "/projects/[id]/governance/reports";
const REPORT_PAGE = "/projects/[id]/governance/reports/[reportId]";

export const startGovernanceReportAction = action({
  name: "governance.startReport",
  schema: startReportInput,
  permission: "governance:create",
  revalidate: [REPORTS_PAGE],
  refusals: {
    VALIDATION: (_input, reason) =>
      reason === messages.governance.reports.notRatedChoose ? reason : messages.errors.rejected,
  },
  handler: async (input, ctx) => {
    const project = await getProjectById(input.projectId, ctx.session.userId);
    if (!reportTypesFor(project.GovernanceMode).includes(input.reportType)) {
      throw new AppError("VALIDATION", messages.governance.reports.typeNotOffered);
    }
    const sources = await gatherReportSources(input.projectId, ctx.session.userId, project, {
      reportType: input.reportType,
      stageId: input.stageId,
      riskIssueId: input.riskIssueId,
      workPackageIds: input.workPackageIds,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      visibilityScope: input.visibilityScope,
    });
    const body = buildReportDraftFromRegisters(input.reportType, sources);
    const overallRag =
      input.overallRag ??
      (
        await getProjectHealthSummary(input.projectId, ctx.session.userId, {
          sharedOnly: input.visibilityScope !== "Internal",
        })
      ).RegisterHealthRag;
    if (overallRag === null) {
      throw new AppError("VALIDATION", messages.governance.reports.notRatedChoose);
    }
    return createGovernanceReport(
      { ...input, nextRevisionDate: null, documentLink: null, overallRag, body },
      ctx.session.userId,
    );
  },
});

export const updateGovernanceReportAction = action({
  name: "governance.updateReport",
  schema: updateReportInput,
  permission: "governance:update",
  revalidate: [REPORTS_PAGE, REPORT_PAGE],
  handler: (input, ctx) => updateGovernanceReport(input, ctx.session.userId),
});

export const finalizeGovernanceReportAction = action({
  name: "governance.finalizeReport",
  schema: finalizeReportInput,
  permission: "governance:update",
  revalidate: [REPORTS_PAGE, REPORT_PAGE],
  handler: async (input, ctx) => {
    const bundle = await getGovernanceReport(input.reportId, ctx.session.userId);
    if (bundle === null) throw new AppError("NOT_FOUND", "Report not found");
    const criteria = bundle.report.body.overview.qualityCriteria;
    if (!qualityGatePassed(criteria)) {
      throw new AppError(
        "VALIDATION",
        `${messages.governance.reports.gateBlocked} ${unmetCriteria(criteria).join("; ")}`,
      );
    }
    return finalizeGovernanceReport(
      input,
      ctx.session.userId,
      bundle.report.body,
      new Date().toISOString(),
    );
  },
});

export const setReportApprovalsAction = action({
  name: "governance.setReportApprovals",
  schema: setApprovalsInput,
  permission: "governance:update",
  revalidate: [REPORT_PAGE],
  handler: (input, ctx) => setReportApprovals(input, ctx.session.userId),
});

export const setReportDistributionAction = action({
  name: "governance.setReportDistribution",
  schema: setDistributionInput,
  permission: "governance:update",
  revalidate: [REPORT_PAGE],
  handler: (input, ctx) => setReportDistribution(input, ctx.session.userId),
});

export const deleteGovernanceReportAction = action({
  name: "governance.deleteReport",
  schema: deleteReportInput,
  permission: "governance:delete",
  revalidate: [REPORTS_PAGE],
  handler: (input, ctx) => deleteGovernanceReport(input, ctx.session.userId),
});

/** What is behind a project's health colour, read when the colour is clicked. */
export const listHealthCausesAction = action({
  name: "governance.healthCauses",
  schema: listHealthCausesInput,
  permission: "projects:read",
  licence: "read",
  handler: async (input, ctx) => {
    const [summary, causes] = await Promise.all([
      getProjectHealthSummary(input.projectId, ctx.session.userId),
      listHealthCauses(input.projectId, ctx.session.userId),
    ]);
    return healthAnswer(summary, causes);
  },
});
