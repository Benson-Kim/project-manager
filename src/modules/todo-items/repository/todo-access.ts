import { canInProject } from "@/lib/auth/rbac";
import {
  getProjectPermissions,
  type ProjectPermissions,
} from "@/modules/projects/repository/project-access";
import type { TodoItemRow } from "../schemas/todo-item";

/**
 * What a page may offer on a to-do (mirrors dbo.usp_TodoItem_AssertAccess, ADR-0021).
 * Outside a project the proc's level decides: the creator (or an Admin) manages the
 * to-do, its assignee may edit but not delete it. A to-do in a project
 * follows the actor's level there; with no to-do (a new one), the project-less
 * level applies. Pass only a to-do returned by getTodoItemById for this actor.
 */
export async function getTodoPermissions(
  todo: Pick<TodoItemRow, "ProjectId" | "ActorAccess"> | null,
  actorUserId: number,
): Promise<ProjectPermissions> {
  if (todo && todo.ProjectId === null) {
    const level = todo.ActorAccess ?? "Viewer";
    return (permission) => canInProject(level, permission);
  }
  return getProjectPermissions(todo?.ProjectId ?? null, actorUserId);
}
