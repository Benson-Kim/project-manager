import { z } from "zod";
import { execProc } from "@/lib/db";

const retainedRowSchema = z.object({ Sha256: z.string().regex(/^[0-9a-f]{64}$/) });

export async function listRetainedHashesSystem(graceDays: number): Promise<Set<string>> {
  const rows = await execProc("usp_FileAttachment_ListRetainedSystem", { GraceDays: graceDays });
  return new Set(rows.map((r) => retainedRowSchema.parse(r).Sha256));
}

export interface SweepAuditInput {
  deleted: number;
  kept: number;
  tempDeleted: number;
  source: "action" | "scheduled" | "desktop";
  actorUserId: number | null;
}

export async function recordFileSweepAudit(input: SweepAuditInput): Promise<void> {
  await execProc("usp_FileAttachment_RecordSweepAudit", {
    DeletedCount: input.deleted,
    KeptCount: input.kept,
    TempDeletedCount: input.tempDeleted,
    Source: input.source,
    ActorUserId: input.actorUserId,
  });
}
