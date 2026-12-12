"use server";

import { revalidatePath } from "next/cache";
import { action } from "@/lib/action";
import { listRecycleBin, restoreRecycleBinItem } from "../repository/recycle-bin";
import { listRecycleBinInput, restoreRecycleBinInput } from "../schemas/recycle-bin";

/**
 * Lists soft-deleted records and attachments in a project for Managers / Admins.
 */
export const listRecycleBinAction = action({
  name: "recycle-bin.list",
  schema: listRecycleBinInput,
  permission: "projects:delete",
  licence: "read",
  handler: (input, ctx) => listRecycleBin(input, ctx.session.userId),
});

/**
 * Restores one deleted item from the project recycle bin.
 */
export const restoreRecycleBinAction = action({
  name: "recycle-bin.restore",
  schema: restoreRecycleBinInput,
  permission: "projects:delete",
  handler: async (input, ctx) => {
    const restored = await restoreRecycleBinItem(input, ctx.session.userId);
    revalidatePath(`/projects/${input.projectId}`);
    return restored;
  },
});
