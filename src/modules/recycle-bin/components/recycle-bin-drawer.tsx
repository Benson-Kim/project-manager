"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, Sheet } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { formatDateTime, formatFileSize } from "@/lib/format";
import { notifySaved } from "@/lib/cross-window";
import { recycleBin as recycleBinMessages } from "@/lib/messages/projects";
import { humanize } from "@/modules/audit/model";
import { listRecycleBinAction, restoreRecycleBinAction } from "../actions";
import type { RecycleBinItem } from "../schemas/recycle-bin";

const M = recycleBinMessages;

function itemKey(item: Pick<RecycleBinItem, "EntityName" | "EntityId">): string {
  return `${item.EntityName}:${item.EntityId}`;
}

function itemLabel(item: Pick<RecycleBinItem, "EntityName" | "EntityId" | "DisplayName">): string {
  return item.DisplayName || `${humanize(item.EntityName)} #${item.EntityId}`;
}

/**
 * Manager-only slide-over Recycle Bin drawer for restoring deleted project records
 * and file attachments.
 */
export function RecycleBinDrawer({ projectId }: { projectId: number }) {
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<RecycleBinItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [collisionTarget, setCollisionTarget] = useState<RecycleBinItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await listRecycleBinAction({ projectId });
      if (result.ok) {
        setItems(result.data);
      } else {
        setError(result.error.message || M.loadFailed);
      }
    } catch {
      setError(M.loadFailed);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const openDrawer = () => {
    setOpen(true);
    void load();
  };

  const restore = async (item: RecycleBinItem, collisionPolicy: "refuse" | "rename") => {
    const key = itemKey(item);
    setRestoringKey(key);
    setError(null);
    try {
      const result = await restoreRecycleBinAction({
        projectId,
        entityName: item.EntityName,
        entityId: item.EntityId,
        collisionPolicy,
      });
      if (result.ok) {
        setCollisionTarget(null);
        const restoredName = result.data?.DisplayName ?? itemLabel(item);
        toast({ variant: "success", title: M.restoredToast(restoredName) });
        router.refresh();
        notifySaved();
        await load();
        return;
      }
      if (result.error.code === "DUPLICATE" && collisionPolicy === "refuse") {
        setCollisionTarget(item);
        return;
      }
      setCollisionTarget(null);
      setError(result.error.message);
    } catch {
      setCollisionTarget(null);
      setError(M.loadFailed);
    } finally {
      setRestoringKey(null);
    }
  };

  return (
    <>
      <Button
        variant="secondary"
        size="compact"
        onClick={openDrawer}
        data-testid="recycle-bin-trigger"
      >
        {M.trigger}
      </Button>
      <Sheet open={open} onOpenChange={setOpen} title={M.title} description={M.subtitle} wide>
        <div className="flex flex-col gap-4" data-testid="recycle-bin-panel">
          <div className="flex justify-end">
            <Button
              size="compact"
              variant="secondary"
              disabled={loading}
              onClick={() => void load()}
            >
              {M.refresh}
            </Button>
          </div>

          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}

          {loading && items.length === 0 ? (
            <p className="text-sm text-ink-muted">{M.loading}</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-ink-muted">{M.empty}</p>
          ) : (
            <ul className="flex flex-col gap-2" data-testid="recycle-bin-list">
              {items.map((item) => {
                const key = itemKey(item);
                const busy = restoringKey === key;
                const blocked = item.ParentDeleted || item.BlobMissing;
                return (
                  <li
                    key={key}
                    className="flex flex-col gap-2 rounded-md border border-line bg-surface p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge value={humanize(item.EntityName)} />
                        <span className="font-medium text-ink wrap-anywhere">
                          {itemLabel(item)}
                        </span>
                        {item.SizeBytes !== null ? (
                          <span className="text-xs text-ink-muted tabular-nums">
                            {formatFileSize(item.SizeBytes)}
                          </span>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                        {item.DeletedAtUtc ? (
                          <span>{M.deletedOn(formatDateTime(item.DeletedAtUtc))}</span>
                        ) : null}
                        {item.DeletedByName ? <span>{item.DeletedByName}</span> : null}
                        {item.ParentLabel ? <span>{item.ParentLabel}</span> : null}
                      </div>
                      {item.ParentDeleted ? (
                        <p className="text-xs font-medium text-warning">{M.restoreParentFirst}</p>
                      ) : null}
                      {item.BlobMissing ? (
                        <p className="text-xs font-medium text-danger">{M.blobMissing}</p>
                      ) : null}
                      {item.CollisionDetail && !item.ParentDeleted && !item.BlobMissing ? (
                        <p className="text-xs font-medium text-warning">{item.CollisionDetail}</p>
                      ) : null}
                    </div>
                    <div className="shrink-0">
                      <Button
                        size="compact"
                        variant="secondary"
                        pending={busy}
                        disabled={blocked || restoringKey !== null}
                        title={
                          item.ParentDeleted
                            ? M.restoreParentFirst
                            : item.BlobMissing
                              ? M.blobMissing
                              : undefined
                        }
                        onClick={() => void restore(item, "refuse")}
                        data-testid={`recycle-restore-${item.EntityName}-${item.EntityId}`}
                      >
                        {busy ? M.restoring : M.restore}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Sheet>

      <Dialog
        open={collisionTarget !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setCollisionTarget(null);
        }}
        title={M.renamePromptTitle}
        description={M.renamePromptBody}
      >
        {collisionTarget ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm font-medium text-ink wrap-anywhere">
              {itemLabel(collisionTarget)}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                disabled={restoringKey !== null}
                onClick={() => setCollisionTarget(null)}
              >
                {M.cancel}
              </Button>
              <Button
                pending={restoringKey !== null}
                onClick={() => void restore(collisionTarget, "rename")}
                data-testid="recycle-restore-rename-confirm"
              >
                {M.restoreRenamed}
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </>
  );
}
