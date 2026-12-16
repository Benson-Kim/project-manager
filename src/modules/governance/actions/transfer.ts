"use server";

import { action } from "@/lib/action";
import { withTransaction } from "@/lib/db";
import { messages } from "@/lib/messages";
import { buildModuleTransferExport, planModuleTransferImport } from "@/lib/transfer/service";
import { transferExportInput, transferImportInput } from "@/lib/transfer/transfer-input";
import { getProjectById } from "@/modules/projects/repository/projects";
import { governanceTransfer } from "../transfer";

/**
 * Carrying a project's governance registers between two copies of the program (ADR-0003). The
 * export is a read, so a viewer may take one; bringing a file in writes the registers, so it asks
 * for the same level every governance write asks for. An import reads the whole file and decides
 * what it would do before anything is written, and writes all of it in one transaction.
 */

export const exportGovernanceAction = action({
  name: "governance.export",
  schema: transferExportInput,
  permission: "governance:read",
  handler: async (input, ctx) => {
    const project = await getProjectById(input.projectId, ctx.session.userId);
    return buildModuleTransferExport(
      governanceTransfer,
      project.ProjectName,
      messages.transfer.governanceFile,
      { projectId: input.projectId, actorUserId: ctx.session.userId },
      messages.app.name,
    );
  },
});

export const previewGovernanceImportAction = action({
  name: "governance.previewImport",
  schema: transferImportInput,
  permission: "governance:read",
  handler: async (input, ctx) =>
    (await planModuleTransferImport(governanceTransfer, input, ctx.session.userId)).report,
});

export const importGovernanceAction = action({
  name: "governance.import",
  schema: transferImportInput,
  permission: "governance:create",
  revalidate: [
    "/projects/[id]/governance/stages",
    "/projects/[id]/governance/quality",
    "/projects/[id]/governance/benefits",
    "/projects/[id]/governance/lessons",
    "/projects/[id]/governance/reports",
    "/reports",
  ],
  handler: async (input, ctx) => {
    const plan = await planModuleTransferImport(governanceTransfer, input, ctx.session.userId);
    await withTransaction((tx) => plan.apply(tx, input.projectId));
    return plan.report;
  },
});
