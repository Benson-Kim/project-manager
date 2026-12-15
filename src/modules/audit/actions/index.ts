"use server";

import { action } from "@/lib/action";
import { getProjectAuditEntry, listProjectAuditLog } from "../repository/audit-log";
import { getProjectAuditEntryInput, listProjectAuditInput } from "../schemas/audit-log";

/**
 * Lists project-scoped audit entries for project Managers and Admins.
 */
export const listProjectAuditAction = action({
  name: "audit.listForProject",
  schema: listProjectAuditInput,
  permission: "projects:audit",
  licence: "read",
  handler: (input, ctx) => listProjectAuditLog(input, ctx.session.userId),
});

/**
 * Fetches before/after JSON for a single project audit entry.
 */
export const getProjectAuditEntryAction = action({
  name: "audit.getByIdForProject",
  schema: getProjectAuditEntryInput,
  permission: "projects:audit",
  licence: "read",
  handler: (input, ctx) =>
    getProjectAuditEntry(input.projectId, input.auditLogId, ctx.session.userId),
});
