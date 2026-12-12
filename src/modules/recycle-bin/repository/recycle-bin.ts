import { execProc } from "@/lib/db";
import { uploadsQuotaBytes } from "@/lib/env";
import { openNoFollow, resolveStoredFile, storedFilesRoot } from "@/lib/files/store";
import {
  listRecycleBinInput,
  recycleBinItemSchema,
  restoreRecycleBinInput,
  restoredRecycleBinRowSchema,
  type ListRecycleBinInput,
  type RecycleBinItem,
  type RestoreRecycleBinInput,
  type RestoredRecycleBinRow,
} from "../schemas/recycle-bin";

async function checkStoredBlobExists(root: string, storagePath: string): Promise<boolean> {
  try {
    const filePath = resolveStoredFile(root, storagePath);
    const { handle } = await openNoFollow(filePath);
    await handle.close().catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

/**
 * Lists soft-deleted items in a project and verifies on-disk blob
 * presence for `app.FileAttachment` rows with a stored path.
 */
export async function listRecycleBin(
  input: number | ListRecycleBinInput,
  actorUserId: number,
): Promise<RecycleBinItem[]> {
  const parsed = listRecycleBinInput.parse(
    typeof input === "number" ? { projectId: input } : input,
  );
  const rows = await execProc("usp_RecycleBin_List", {
    ProjectId: parsed.projectId,
    ActorUserId: actorUserId,
    EntityName: parsed.entityName || null,
    Search: parsed.search || null,
    Page: parsed.page,
    PageSize: parsed.pageSize,
  });
  const items = rows.map((row) => recycleBinItemSchema.parse(row));

  const needsDiskCheck = items.some(
    (item) => item.EntityName === "app.FileAttachment" && item.StoragePath !== null,
  );
  if (!needsDiskCheck) return items;

  let root: string | null = null;
  try {
    root = storedFilesRoot();
  } catch {
    root = null;
  }

  return Promise.all(
    items.map(async (item) => {
      if (item.EntityName !== "app.FileAttachment" || item.StoragePath === null) {
        return item;
      }
      if (!root) {
        return { ...item, BlobMissing: true };
      }
      const exists = await checkStoredBlobExists(root, item.StoragePath);
      return exists ? item : { ...item, BlobMissing: true };
    }),
  );
}

/**
 * Restores a soft-deleted item or attachment within the project,
 * passing the per-project upload quota so attachments cannot bypass storage caps.
 */
export async function restoreRecycleBinItem(
  input: RestoreRecycleBinInput,
  actorUserId: number,
): Promise<RestoredRecycleBinRow | null> {
  const parsed = restoreRecycleBinInput.parse(input);
  const rows = await execProc("usp_RecycleBin_Restore", {
    ProjectId: parsed.projectId,
    EntityName: parsed.entityName,
    EntityId: parsed.entityId,
    ActorUserId: actorUserId,
    CollisionPolicy: parsed.collisionPolicy,
    QuotaBytes: uploadsQuotaBytes(),
  });
  return rows[0] ? restoredRecycleBinRowSchema.parse(rows[0]) : null;
}
