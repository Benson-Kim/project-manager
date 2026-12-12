"use server";

import { action } from "@/lib/action";
import { heartbeatEditSession } from "../repository/edit-sessions";
import {
  heartbeatEditSessionInput,
  othersOn,
  permissionFor,
  type PresenceUser,
} from "../schemas/edit-session";

/**
 * An open editor's heartbeat: it needs read access to the record (the role here, the project in
 * the proc), changes no project data, and answers the other people on the record by name only.
 */
export const editSessionHeartbeatAction = action({
  name: "edit-sessions.heartbeat",
  schema: heartbeatEditSessionInput,
  permission: (input) => permissionFor(input.entityName),
  licence: "read",
  handler: async (input, ctx): Promise<{ others: PresenceUser[] }> => {
    const rows = await heartbeatEditSession(input, ctx.session.userId);
    return { others: othersOn(rows, ctx.session.userId) };
  },
});
