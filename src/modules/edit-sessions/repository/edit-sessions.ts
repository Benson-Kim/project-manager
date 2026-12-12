import { z } from "zod";
import { execProc } from "@/lib/db";
import {
  liveSessionRowSchema,
  type HeartbeatEditSessionInput,
  type LiveSessionRow,
  type ReleaseEditSessionInput,
} from "../schemas/edit-session";

/**
 * Edit presence: stored procedures only. The heartbeat proc checks that the actor can read the
 * record's project, records the session and answers who is on the record now; release removes
 * the actor's own session and nobody else's.
 */

export async function heartbeatEditSession(
  input: HeartbeatEditSessionInput,
  actorUserId: number,
): Promise<LiveSessionRow[]> {
  const rows = await execProc("usp_EditSession_Heartbeat", {
    ActorUserId: actorUserId,
    EntityName: input.entityName,
    EntityId: input.entityId,
    ClientId: input.clientId,
    Mode: input.mode,
  });
  return z.array(liveSessionRowSchema).parse(rows);
}

export async function releaseEditSession(
  input: ReleaseEditSessionInput,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_EditSession_Release", {
    ActorUserId: actorUserId,
    EntityName: input.entityName,
    EntityId: input.entityId,
    ClientId: input.clientId,
  });
}
