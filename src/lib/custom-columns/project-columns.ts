import type { Permission } from "@/lib/auth/types";
import type { ColumnLabel, RegisterColumn } from "./register";

type ColumnSource = {
  listLabels(projectId: number | null, actorUserId: number): Promise<ColumnLabel[]>;
  listColumns(projectId: number | null, actorUserId: number): Promise<RegisterColumn[]>;
};

type ProjectPermissions = (
  projectId: number | null,
  actorUserId: number,
) => Promise<(permission: Permission) => boolean>;

/**
 * The one space a cross-project list is narrowed to: a project, or the shared space of the records
 * that belong to none (projectId null). Null is no one space — the list shows them all, and a column
 * added or renamed there would belong to no space in particular, so none is offered.
 */
export type ColumnSpace = { projectId: number | null } | null;

export type ColumnRights = { create: Permission; update: Permission; delete: Permission };

export type ProjectColumns = {
  /** Whose columns these are; a null projectId is the shared space. */
  columnSpace: { projectId: number | null };
  labels: ColumnLabel[];
  addedColumns: RegisterColumn[];
  canManageColumns: { create: boolean; update: boolean; delete: boolean };
};

export async function loadProjectColumns(
  space: ColumnSpace,
  deps: { columns: ColumnSource; permissions: ProjectPermissions; rights: ColumnRights },
  actorUserId: number,
): Promise<ProjectColumns | null> {
  if (space === null) return null;
  const { projectId } = space;
  const [allows, labels, addedColumns] = await Promise.all([
    deps.permissions(projectId, actorUserId),
    deps.columns.listLabels(projectId, actorUserId),
    deps.columns.listColumns(projectId, actorUserId),
  ]);
  return {
    columnSpace: { projectId },
    labels,
    addedColumns,
    canManageColumns: {
      create: allows(deps.rights.create),
      update: allows(deps.rights.update),
      delete: allows(deps.rights.delete),
    },
  };
}
