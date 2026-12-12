import { execProc } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { DEFAULT_PAGE_SIZE, toProcListParams, type ListParams } from "@/lib/list-params";
import {
  auditEntrySchema,
  auditLogRowSchema,
  listProjectAuditInput,
  projectAuditEntrySchema,
  projectAuditLogRowSchema,
  type AuditEntry,
  type AuditListFilters,
  type AuditLogRow,
  type ListProjectAuditInput,
  type ProjectAuditEntry,
  type ProjectAuditLogRow,
} from "../schemas/audit-log";

/**
 * Audit log reads — stored procedures only, zod row parsing (STANDARDS §2.5). Both procs refuse a
 * non-Admin (FORBIDDEN_ROW), so a caller that skips the page's role check still gets nothing.
 */

export async function listAuditLog(
  params: ListParams,
  actorUserId: number,
  pageSize: number = DEFAULT_PAGE_SIZE,
  filters?: AuditListFilters,
): Promise<{ rows: AuditLogRow[]; totalCount: number }> {
  // The proc appends TotalCount to every row; the row schema strips it.
  const rows = await execProc<AuditLogRow & { TotalCount: number }>("usp_Audit_List", {
    ActorUserId: actorUserId,
    ProjectId: null,
    ...toProcListParams(params, pageSize),
    ...(filters?.action ? { Action: filters.action } : {}),
    ...(filters?.ipAddress ? { IpAddress: filters.ipAddress } : {}),
    ...(filters?.entityId ? { EntityId: filters.entityId } : {}),
    ...(filters?.fromUtc ? { FromUtc: filters.fromUtc } : {}),
    ...(filters?.toUtc ? { ToUtc: filters.toUtc } : {}),
  });
  return {
    rows: rows.map((r) => auditLogRowSchema.parse(r)),
    totalCount: Number(rows[0]?.TotalCount ?? 0),
  };
}

export async function getAuditEntry(auditLogId: number, actorUserId: number): Promise<AuditEntry> {
  const rows = await execProc<AuditEntry>("usp_Audit_GetById", {
    AuditLogId: auditLogId,
    ActorUserId: actorUserId,
  });
  if (!rows[0]) throw new AppError("NOT_FOUND", "Audit entry not found");
  return auditEntrySchema.parse(rows[0]);
}

/** Lists project-scoped audit history for project Managers (omits IpAddress). */
export async function listProjectAuditLog(
  input: ListProjectAuditInput,
  actorUserId: number,
): Promise<{ rows: ProjectAuditLogRow[]; totalCount: number }> {
  const parsed = listProjectAuditInput.parse(input);
  const rows = await execProc<ProjectAuditLogRow & { TotalCount?: number }>(
    "usp_Audit_ListForProject",
    {
      ProjectId: parsed.projectId,
      ActorUserId: actorUserId,
      Search: parsed.search || null,
      Action: parsed.action || null,
      EntityName: parsed.entityName || null,
      FromUtc: parsed.fromUtc ?? null,
      ToUtc: parsed.toUtc ?? null,
      Page: parsed.page,
      PageSize: parsed.pageSize,
    },
  );
  return {
    rows: rows.map((r) => projectAuditLogRowSchema.parse(r)),
    totalCount: Number(rows[0]?.TotalCount ?? 0),
  };
}

/** Fetches one project-scoped audit entry with before/after JSON (omits IpAddress). */
export async function getProjectAuditEntry(
  projectId: number,
  auditLogId: number,
  actorUserId: number,
): Promise<ProjectAuditEntry> {
  const rows = await execProc<ProjectAuditEntry>("usp_Audit_GetByIdForProject", {
    ProjectId: projectId,
    AuditLogId: auditLogId,
    ActorUserId: actorUserId,
  });
  if (!rows[0]) throw new AppError("NOT_FOUND", "Audit entry not found");
  return projectAuditEntrySchema.parse(rows[0]);
}
