import { uploadsRoot } from "@/lib/files/store";
import { SWEEP_GRACE_DAYS, sweepOrphanFiles, type SweepResult } from "@/lib/files/sweep";
import { withSweepGuard } from "@/lib/files/sweep-guard";
import { listRetainedHashes } from "./repository/attachments";
import {
  listRetainedHashesSystem,
  recordFileSweepAudit,
  withFileSweepLock,
  type SweepAuditInput,
} from "./repository/sweep";

/**
 * Deletes stored files no attachment uses any more, one sweep at a time across every session and
 * server, and records it. With an actor, the database checks that they are an Admin; without one
 * the caller must have checked the scheduler's token.
 */
export function runFileSweep({
  source,
  actorUserId,
}: Pick<SweepAuditInput, "source" | "actorUserId">): Promise<SweepResult> {
  return withSweepGuard(() =>
    withFileSweepLock(async (tx) => {
      const retained =
        actorUserId === null
          ? await listRetainedHashesSystem(SWEEP_GRACE_DAYS, tx)
          : await listRetainedHashes(SWEEP_GRACE_DAYS, actorUserId, tx);
      const result = await sweepOrphanFiles(await uploadsRoot(), retained, {
        graceDays: SWEEP_GRACE_DAYS,
      });
      await recordFileSweepAudit({ ...result, source, actorUserId }, tx);
      return result;
    }),
  );
}
