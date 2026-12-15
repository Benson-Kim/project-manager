import type { OffboardPreviewRow } from "./schemas/person";

export interface OffboardProject {
  projectId: number;
  projectName: string;
  total: number;
  counts: { entityName: string; openCount: number }[];
}

/**
 * The preview's rows folded into one entry per project, so the wizard asks once per project who
 * takes the work. Projects keep the order the preview gave them; a register with nothing open is
 * left out, and so is a project left with nothing at all.
 */
export function offboardProjects(rows: readonly OffboardPreviewRow[]): OffboardProject[] {
  const byProject = new Map<number, OffboardProject>();
  for (const row of rows) {
    if (row.openCount <= 0) continue;
    const project = byProject.get(row.projectId) ?? {
      projectId: row.projectId,
      projectName: row.projectName,
      total: 0,
      counts: [],
    };
    project.total += row.openCount;
    project.counts.push({ entityName: row.entityName, openCount: row.openCount });
    byProject.set(row.projectId, project);
  }
  return [...byProject.values()];
}

/** The plan the offboard proc takes: one entry per project, null where the work is left open. */
export function reassignmentPlan(
  projects: readonly OffboardProject[],
  picks: ReadonlyMap<number, number | null>,
): { projectId: number; replacementPersonId: number | null }[] {
  return projects.map((project) => ({
    projectId: project.projectId,
    replacementPersonId: picks.get(project.projectId) ?? null,
  }));
}
