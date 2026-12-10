import { z } from "zod";
import * as db from "@/lib/db";

const retainedRowSchema = z.object({ Sha256: z.string().regex(/^[0-9a-f]{64}$/) });

/**
 * Serializes orphan sweeps across desktop Windows sessions and server workers
 * using SQL Server sp_getapplock (@Resource = N'file-sweep') when transactions are available.
 */
export async function withFileSweepLock<T>(
  run: (tx: db.DbTransaction | null) => Promise<T>,
): Promise<T> {
  if (typeof db.withTransaction === "function" && typeof db.execProcTx === "function") {
    return db.withTransaction(async (tx) => {
      await db.execProcTx(tx, "usp_FileAttachment_AcquireSweepLock");
      return run(tx);
    });
  }
  return run(null);
}

export async function listRetainedHashesSystem(
  graceDays: number,
  tx: db.DbTransaction | null = null,
): Promise<Set<string>> {
  const rows = tx
    ? await db.execProcTx(tx, "usp_FileAttachment_ListRetainedSystem", { GraceDays: graceDays })
    : await db.execProc("usp_FileAttachment_ListRetainedSystem", { GraceDays: graceDays });
  return new Set(rows.map((r) => retainedRowSchema.parse(r).Sha256));
}

export interface SweepAuditInput {
  deleted: number;
  kept: number;
  tempDeleted: number;
  source: "action" | "scheduled" | "desktop";
  actorUserId: number | null;
}

export async function recordFileSweepAudit(
  input: SweepAuditInput,
  tx: db.DbTransaction | null = null,
): Promise<void> {
  const params = {
    DeletedCount: input.deleted,
    KeptCount: input.kept,
    TempDeletedCount: input.tempDeleted,
    Source: input.source,
    ActorUserId: input.actorUserId,
  };
  if (tx) {
    await db.execProcTx(tx, "usp_FileAttachment_RecordSweepAudit", params);
  } else {
    await db.execProc("usp_FileAttachment_RecordSweepAudit", params);
  }
}
