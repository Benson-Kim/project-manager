"use server";

import { action } from "@/lib/action";
import { withTransaction } from "@/lib/db";
import { buildTransferExport } from "@/modules/transfer/export-file";
import { planTransferImport } from "@/modules/transfer/import-plan";
import {
  transferExportInput,
  transferImportInput,
} from "@/modules/transfer/schemas/transfer-input";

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
  handler: (input, ctx) =>
    buildTransferExport("requirements", {
      projectId: input.projectId,
      actorUserId: ctx.session.userId,
    }),
});

export const previewRequirementsImportAction = action({
  name: "requirements.previewImport",
  schema: transferImportInput,
  permission: "requirements:read",
  handler: async (input, ctx) =>
    (await planTransferImport("requirements", input, ctx.session.userId)).report,
});

export const importRequirementsAction = action({
  name: "requirements.import",
  schema: transferImportInput,
  permission: "requirements:create",
  revalidate: ["/projects/[id]/requirements"],
  handler: async (input, ctx) => {
    const plan = await planTransferImport("requirements", input, ctx.session.userId);
    await withTransaction((tx) => plan.apply(tx, input.projectId));
    return plan.report;
  },
});
