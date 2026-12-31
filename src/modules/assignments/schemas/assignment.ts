import { z } from "zod";

/**
 * One piece of assigned work as the cross-project index holds it (app.Assignment). The writer of
 * each register keeps the index in step inside its own transaction; this side only reads it.
 */

const isoDay = z
  .union([z.string(), z.date()])
  .transform((value) =>
    typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10),
  );

export const assignmentRowSchema = z
  .object({
    AssignmentId: z.number().int().positive(),
    ProjectId: z.number().int().positive().nullable(),
    ProjectName: z.string().nullable(),
    EntityName: z.string(),
    EntityId: z.number().int().positive(),
    WorkTitle: z.string(),
    DueDate: isoDay.nullable(),
    Status: z.string().nullable(),
    EffortHours: z.coerce.number().nullable(),
  })
  .transform((row) => ({
    assignmentId: row.AssignmentId,
    projectId: row.ProjectId,
    projectName: row.ProjectName,
    entityName: row.EntityName,
    entityId: row.EntityId,
    workTitle: row.WorkTitle,
    dueDate: row.DueDate,
    status: row.Status,
    effortHours: row.EffortHours,
  }));

export type Assignment = z.output<typeof assignmentRowSchema>;

export const listMyAssignmentsInput = z.object({ includeDone: z.boolean().default(false) });

export type ListMyAssignmentsInput = z.input<typeof listMyAssignmentsInput>;

/** The registers the index covers, named as the audit log names them, without the schema. */
export const ASSIGNED_ENTITIES = [
  "KeyDeliverable",
  "MeetingActionItem",
  "MeetingActionFollowUp",
  "BoardCard",
  "ChecklistItem",
  "Requirement",
  "Decision",
  "RiskIssue",
  "TodoItem",
  "DailyActivity",
  "ParkingLotItem",
  "QuestionAnswer",
  "FollowOnAction",
  "Lesson",
  "ResponsibilityAssignment",
] as const;

export type AssignedEntity = (typeof ASSIGNED_ENTITIES)[number];

/** "app.RiskIssue" and "RiskIssue" are the same register; anything else is not one of ours. */
export function assignedEntity(entityName: string): AssignedEntity | null {
  const bare = entityName.replace(/^app\./i, "");
  return (ASSIGNED_ENTITIES as readonly string[]).includes(bare) ? (bare as AssignedEntity) : null;
}

const SEGMENT: Record<AssignedEntity, { segment: string; param: string | null }> = {
  KeyDeliverable: { segment: "deliverables", param: "d" },
  MeetingActionItem: { segment: "meetings", param: null },
  MeetingActionFollowUp: { segment: "meetings", param: null },
  BoardCard: { segment: "boards", param: null },
  ChecklistItem: { segment: "checklists", param: null },
  Requirement: { segment: "requirements", param: "id" },
  Decision: { segment: "decisions", param: "id" },
  RiskIssue: { segment: "risks-issues", param: "id" },
  TodoItem: { segment: "todos", param: "id" },
  DailyActivity: { segment: "daily-activities", param: "id" },
  ParkingLotItem: { segment: "parking-lot", param: "id" },
  QuestionAnswer: { segment: "questions-answers", param: "id" },
  FollowOnAction: { segment: "governance/benefits", param: null },
  Lesson: { segment: "governance/lessons", param: null },
  ResponsibilityAssignment: { segment: "responsibility", param: null },
};

/** The pages of the registers that also hold work outside any project. */
const PROJECTLESS_PATH: Partial<Record<AssignedEntity, string>> = {
  TodoItem: "/todo",
  DailyActivity: "/daily-activities",
  BoardCard: "/boards",
};

/** Where a piece of work lives: the record itself where its section opens one from the address. */
export function assignmentHref(
  assignment: Pick<Assignment, "projectId" | "entityName" | "entityId">,
): string {
  const entity = assignedEntity(assignment.entityName);
  const { projectId, entityId } = assignment;
  const home = projectId === null ? "/" : `/projects/${projectId}`;
  if (!entity) return home;
  const { segment, param } = SEGMENT[entity];
  const path = projectId === null ? PROJECTLESS_PATH[entity] : `${home}/${segment}`;
  if (!path) return home;
  return param ? `${path}?${param}=${entityId}` : path;
}
