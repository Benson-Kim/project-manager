import { z } from "zod";
import { execProcTx, withTransaction, type DbTransaction } from "@/lib/db";

const retainedRowSchema = z.object({ Sha256: z.string().regex(/^[0-9a-f]{64}$/) });

/**
 * Serializes orphan sweeps across desktop Windows sessions and server workers
 * using SQL Server sp_getapplock (@Resource = N'file-sweep').
 */
export async function withFileSweepLock<T>(run: (tx: DbTransaction) => Promise<T>): Promise<T> {
  return withTransaction(async (tx) => {
    await execProcTx(tx, "usp_FileAttachment_AcquireSweepLock");
    return run(tx);
  });
}

export async function listRetainedHashesSystem(
  graceDays: number,
  tx: DbTransaction,
): Promise<Set<string>> {
  const rows = await execProcTx(tx, "usp_FileAttachment_ListRetainedSystem", {
    GraceDays: graceDays,
  });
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
  tx: DbTransaction,
): Promise<void> {
  await execProcTx(tx, "usp_FileAttachment_RecordSweepAudit", {
    DeletedCount: input.deleted,
    KeptCount: input.kept,
    TempDeletedCount: input.tempDeleted,
    Source: input.source,
    ActorUserId: input.actorUserId,
  });
}
