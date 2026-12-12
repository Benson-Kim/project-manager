import { z } from "zod";
import type { Permission } from "@/lib/auth/types";

/**
 * Who else has an editor open (app.EditSession): each open editor says it is still there every
 * HEARTBEAT_MS, and the proc forgets one it has not heard from for 45 seconds. The entity names
 * are the exact strings the procs store; each comes with the permission that reads it.
 */

export const EDIT_SESSION_ENTITIES = {
  whiteboard: { name: "whiteboard", permission: "whiteboard:read" },
  bpmnDiagram: { name: "bpmn-diagram", permission: "bpmn:read" },
  notePage: { name: "note-tab", permission: "notes:read" },
  meetingMinutes: { name: "meeting", permission: "meetings:read" },
} as const satisfies Record<string, { name: string; permission: Permission }>;

type Entities = typeof EDIT_SESSION_ENTITIES;
export type EditSessionEntity = Entities[keyof Entities]["name"];

export const EDIT_SESSION_ENTITY_NAMES = [
  EDIT_SESSION_ENTITIES.whiteboard.name,
  EDIT_SESSION_ENTITIES.bpmnDiagram.name,
  EDIT_SESSION_ENTITIES.notePage.name,
  EDIT_SESSION_ENTITIES.meetingMinutes.name,
] as const;

export function permissionFor(entity: EditSessionEntity): Permission {
  const found = Object.values(EDIT_SESSION_ENTITIES).find((e) => e.name === entity);
  if (!found) throw new Error(`Unknown edit-session entity: ${entity}`);
  return found.permission;
}

export const EDIT_MODES = ["view", "edit"] as const;
export type EditMode = (typeof EDIT_MODES)[number];

export const HEARTBEAT_MS = 15_000;
export const RELEASE_URL = "/api/edit-sessions/release";

const entityNameSchema = z.enum(EDIT_SESSION_ENTITY_NAMES);
const entityIdSchema = z.number().int().positive();
const clientIdSchema = z.uuid();

export const releaseEditSessionInput = z.strictObject({
  entityName: entityNameSchema,
  entityId: entityIdSchema,
  clientId: clientIdSchema,
});
export type ReleaseEditSessionInput = z.infer<typeof releaseEditSessionInput>;

export const heartbeatEditSessionInput = releaseEditSessionInput.extend({
  mode: z.enum(EDIT_MODES),
});
export type HeartbeatEditSessionInput = z.infer<typeof heartbeatEditSessionInput>;

/** A live session as the proc answers it: a name, never an email. */
export const liveSessionRowSchema = z.object({
  UserId: z.number().int(),
  DisplayName: z.string(),
  Mode: z.enum(EDIT_MODES),
  LastSeenUtc: z.date(),
});
export type LiveSessionRow = z.infer<typeof liveSessionRowSchema>;

/** Someone else with the editor open, as the page shows them. */
export interface PresenceUser {
  userId: number;
  name: string;
  mode: EditMode;
}

/**
 * The other people on the record, one entry each: someone with it open in two tabs is editing if
 * either tab is. The actor is left out; the proc does not say which of its own tabs is which.
 */
export function othersOn(rows: readonly LiveSessionRow[], actorUserId: number): PresenceUser[] {
  const byUser = new Map<number, PresenceUser>();
  for (const row of rows) {
    if (row.UserId === actorUserId) continue;
    const seen = byUser.get(row.UserId);
    if (!seen || row.Mode === "edit") {
      byUser.set(row.UserId, { userId: row.UserId, name: row.DisplayName, mode: row.Mode });
    }
  }
  return [...byUser.values()].sort((a, b) => a.name.localeCompare(b.name));
}
