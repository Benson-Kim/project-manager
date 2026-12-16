import type { Permission } from "@/lib/auth/types";
import type { ColumnLabel, RegisterColumn } from "./register";

type ColumnSource = {
  listLabels(projectId: number | null, actorUserId: number): Promise<ColumnLabel[]>;
  listOwnLabels(actorUserId: number): Promise<ColumnLabel[]>;
  listColumns(projectId: number | null, actorUserId: number): Promise<RegisterColumn[]>;
};

type ProjectPermissions = (
  projectId: number | null,
  actorUserId: number,
) => Promise<(permission: Permission) => boolean>;

/**
 * Whose columns a list shows: one project's, or the shared space's for the records that belong to
 * none (projectId null). `everyProject` is the list of them all: it is no one space, so no column
 * can be added there, and the names it shows are the viewer's own (migration 153).
 */
export type ListSpace = { projectId: number | null; everyProject?: boolean };
/** Null when the view has no columns at all (a calendar). */
export type ColumnSpace = ListSpace | null;

export type ColumnRights = { create: Permission; update: Permission; delete: Permission };

export type ProjectColumns = {
  columnSpace: ListSpace;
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
  if (space.everyProject)
    return {
      columnSpace: space,
      labels: await deps.columns.listOwnLabels(actorUserId),
      addedColumns: [],
      canManageColumns: { create: false, update: true, delete: false },
    };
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
