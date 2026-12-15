import { z } from "zod";
import type { ListSort } from "@/lib/list-params";

/** usp_Audit_List is newest first unless the URL asks for OccurredAtUtc ascending. */
export const AUDIT_SORT: ListSort = { columns: ["OccurredAtUtc"], default: null };

/** tedious returns BIGINT as a string — coerce (LESSONS §10). */
const auditLogIdSchema = z.coerce.number().int().positive();

/** usp_Audit_List row. BeforeJson and AfterJson are left out of the list: they can be large. */
export const auditLogRowSchema = z.object({
  AuditLogId: auditLogIdSchema,
  ActorUserId: z.number().int().nullable(),
  ActorName: z.string().nullable(),
  ActorUsername: z.string().nullable(),
  Action: z.string(),
  EntityName: z.string(),
  EntityId: z.string().nullable(),
  IpAddress: z.string().nullable(),
  OccurredAtUtc: z.date(),
});
export type AuditLogRow = z.infer<typeof auditLogRowSchema>;

/** usp_Audit_GetById row: one entry with what it changed. */
export const auditEntrySchema = auditLogRowSchema.extend({
  BeforeJson: z.string().nullable(),
  AfterJson: z.string().nullable(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

/** Project-scoped audit list row: omits IpAddress for project Managers. */
export const projectAuditLogRowSchema = z.object({
  AuditLogId: auditLogIdSchema,
  ProjectId: z.number().int(),
  ActorUserId: z.number().int().nullable(),
  ActorName: z.string().nullable(),
  ActorUsername: z.string().nullable(),
  Action: z.string(),
  EntityName: z.string(),
  EntityId: z.string().nullable(),
  EntityDisplayName: z.string().nullable().optional().default(null),
  OccurredAtUtc: z.date(),
});
export type ProjectAuditLogRow = z.infer<typeof projectAuditLogRowSchema>;

/** Project-scoped audit entry with before/after JSON (omits IpAddress). */
export const projectAuditEntrySchema = projectAuditLogRowSchema.extend({
  BeforeJson: z.string().nullable(),
  AfterJson: z.string().nullable(),
});
export type ProjectAuditEntry = z.infer<typeof projectAuditEntrySchema>;

export const listProjectAuditInput = z.object({
  projectId: z.coerce.number().int().positive(),
  search: z.string().trim().max(100).optional(),
  action: z.string().trim().max(64).optional(),
  entityName: z.string().trim().max(128).optional(),
  fromUtc: z.coerce.date().optional(),
  toUtc: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListProjectAuditInput = z.input<typeof listProjectAuditInput>;

export const getProjectAuditEntryInput = z.object({
  projectId: z.coerce.number().int().positive(),
  auditLogId: auditLogIdSchema,
});
export type GetProjectAuditEntryInput = z.input<typeof getProjectAuditEntryInput>;

/** The [id] route segment: digits only, so "1e3", "0x10" or " 7" never reach the proc. */
export const auditEntryIdParam = z
  .string()
  .regex(/^[1-9]\d{0,14}$/)
  .transform(Number);

export interface AuditListFilters {
  action?: string;
  ipAddress?: string;
  entityId?: string;
  fromUtc?: Date;
  toUtc?: Date;
}

function firstString(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
}

function parseDateBound(raw: string, endOfDay: boolean): Date | undefined {
  if (!raw) return undefined;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? `${raw}${endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z"}`
    : raw;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * The log shows an action in words ("Login failed") and stores it as one ("LoginFailed"); the
 * database compares without regard to case, so dropping the spaces lets either be typed.
 */
function storedAction(typed: string): string {
  return typed.replace(/\s+/g, "");
}

/** Parse optional URL filter query parameters for Settings > Audit log. */
export function parseAuditFilters(
  raw: Record<string, string | string[] | undefined>,
): AuditListFilters {
  const action = storedAction(firstString(raw.action));
  const ipRaw = firstString(raw.ip);
  const entityRaw = firstString(raw.entityId);
  const fromUtc = parseDateBound(firstString(raw.from), false);
  const toUtc = parseDateBound(firstString(raw.to), true);

  return {
    ...(action && action.length <= 64 ? { action } : {}),
    ...(ipRaw && ipRaw.length <= 45 ? { ipAddress: ipRaw } : {}),
    ...(entityRaw && entityRaw.length <= 64 ? { entityId: entityRaw } : {}),
    ...(fromUtc ? { fromUtc } : {}),
    ...(toUtc ? { toUtc } : {}),
  };
}
