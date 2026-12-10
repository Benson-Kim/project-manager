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
 * Carrying a project's work breakdown between two copies of the program. Saving a copy is a read,
 * so anyone who may see the breakdown may take one; bringing a file in writes deliverables, so it
 * asks for the same level the breakdown's own writes ask for. An import reads the whole file and
 * decides what it would do before anything is written, and writes all of it in one go.
 */

export const exportDeliverablesAction = action({
  name: "key-deliverables.export",
  schema: transferExportInput,
  permission: "key-deliverables:read",
  handler: (input, ctx) =>
    buildTransferExport("key-deliverables", {
      projectId: input.projectId,
      actorUserId: ctx.session.userId,
    }),
});

export const previewDeliverablesImportAction = action({
  name: "key-deliverables.previewImport",
  schema: transferImportInput,
  permission: "key-deliverables:read",
  handler: async (input, ctx) =>
    (await planTransferImport("key-deliverables", input, ctx.session.userId)).report,
});

export const importDeliverablesAction = action({
  name: "key-deliverables.import",
  schema: transferImportInput,
  permission: "key-deliverables:create",
  revalidate: ["/projects/[id]/deliverables"],
  handler: async (input, ctx) => {
    const plan = await planTransferImport("key-deliverables", input, ctx.session.userId);
    await withTransaction((tx) => plan.apply(tx, input.projectId));
    return plan.report;
  },
});
