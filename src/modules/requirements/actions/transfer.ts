"use server";

import { action } from "@/lib/action";
import { withTransaction } from "@/lib/db";
import { messages } from "@/lib/messages";
import { buildModuleTransferExport, planModuleTransferImport } from "@/lib/transfer/service";
import { transferExportInput, transferImportInput } from "@/lib/transfer/transfer-input";
import { getProjectById } from "@/modules/projects/repository/projects";
import { requirementsTransfer } from "../transfer";

/**
 * Carrying a project's requirement register between two copies of the program. Saving a copy is a
 * read, so anyone who may see the register may take one; bringing a file in writes requirements,
 * so it asks for the same level the register's own writes ask for. An import reads the whole file
 * and decides what it would do before anything is written, and writes all of it in one go.
 */

export const exportRequirementsAction = action({
  name: "requirements.export",
  schema: transferExportInput,
  permission: "requirements:read",
  handler: async (input, ctx) => {
    const project = await getProjectById(input.projectId, ctx.session.userId);
    return buildModuleTransferExport(
      requirementsTransfer,
      project.ProjectName,
      messages.transfer.requirementsFile,
      { projectId: input.projectId, actorUserId: ctx.session.userId },
      messages.app.name,
    );
  },
});

export const previewRequirementsImportAction = action({
  name: "requirements.previewImport",
  schema: transferImportInput,
  permission: "requirements:read",
  handler: async (input, ctx) =>
    (await planModuleTransferImport(requirementsTransfer, input, ctx.session.userId)).report,
});

export const importRequirementsAction = action({
  name: "requirements.import",
  schema: transferImportInput,
  permission: "requirements:create",
  revalidate: ["/projects/[id]/requirements"],
  handler: async (input, ctx) => {
    const plan = await planModuleTransferImport(requirementsTransfer, input, ctx.session.userId);
    await withTransaction((tx) => plan.apply(tx, input.projectId));
    return plan.report;
  },
});
