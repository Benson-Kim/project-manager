import { Attachments } from "@/components/ui/attachments/attachments";
import { uploadsEnabled } from "@/lib/env";
import { safeErrorMeta } from "@/lib/log";
import { listAttachments } from "../repository/attachments";
import type { AttachmentOwner } from "../schemas/attachment";

/**
 * A saved record's files, loaded on the server and handed to its sheet as a slot, so every
 * register shows the same attachment panel. The list proc checks the owner's own read access;
 * canEdit is the owner section's update permission. A list that cannot be read is left out,
 * and the record itself still opens.
 */
export async function RecordAttachments({
  owner,
  ownerId,
  actorUserId,
  canEdit,
}: {
  owner: AttachmentOwner;
  ownerId: number;
  actorUserId: number;
  canEdit: boolean;
}) {
  const files = await listAttachments(owner, ownerId, actorUserId).catch((err: unknown) => {
    console.error(`[attachments] ${owner} list failed:`, safeErrorMeta(err));
    return null;
  });
  if (!files) return null;
  return (
    <Attachments
      owner={owner}
      ownerId={ownerId}
      files={files}
      canAdd={canEdit}
      canRemove={canEdit}
      uploadsEnabled={uploadsEnabled()}
    />
  );
}
