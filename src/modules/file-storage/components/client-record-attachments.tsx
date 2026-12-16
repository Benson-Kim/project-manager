"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Attachments } from "@/components/ui/attachments/attachments";
import { clientAttachments as clientAttachmentsMessages } from "@/lib/messages/common";
import { listAttachmentsAction } from "../actions";
import type { AttachmentOwner, AttachmentRow } from "../schemas/attachment";

interface Loaded {
  ownerId: number;
  files: AttachmentRow[];
  uploadsEnabled: boolean;
}

/**
 * The attachment panel for a sheet that opens on the client, such as a board card or a
 * deliverable: the same panel, owner config, list proc, quota and upload path as
 * RecordAttachments, with the rows read through an action instead of the page. A list that
 * cannot be read is left out, and the record itself still opens.
 */
export function ClientRecordAttachments({
  owner,
  ownerId,
  canEdit,
}: {
  owner: AttachmentOwner;
  ownerId: number;
  canEdit: boolean;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failedFor, setFailedFor] = useState<number | null>(null);
  const latest = useRef(0);

  const load = useCallback(() => {
    const call = ++latest.current;
    void listAttachmentsAction({ owner, ownerId }).then((result) => {
      if (call !== latest.current) return;
      if (result.ok) {
        setFailedFor(null);
        setLoaded({ ownerId, ...result.data });
      } else setFailedFor(ownerId);
    });
  }, [owner, ownerId]);

  useEffect(load, [load]);

  if (failedFor === ownerId) return null;
  if (!loaded || loaded.ownerId !== ownerId) {
    return (
      <p className="text-sm text-ink-muted" aria-busy="true">
        {clientAttachmentsMessages.loading}
      </p>
    );
  }
  return (
    <Attachments
      owner={owner}
      ownerId={ownerId}
      files={loaded.files}
      canAdd={canEdit}
      canRemove={canEdit}
      uploadsEnabled={loaded.uploadsEnabled}
      reload={load}
    />
  );
}
