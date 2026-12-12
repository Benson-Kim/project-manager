import { execProc } from "@/lib/db";
import { AppError } from "@/lib/errors";
import {
  cloneIncludeJson,
  cloneProjectInput,
  clonedProjectRowSchema,
  cloneSources,
  projectTemplateRowSchema,
  setProjectTemplateInput,
  type ClonedProjectRow,
  type CloneProjectInput,
  type CloneSource,
  type ProjectTemplateRow,
  type SetProjectTemplateInput,
} from "../schemas/project-template";
import { listAllProjects } from "./projects";

/**
 * Templates and clones, through stored procedures only. Every call spells out the parameters it
 * sends; the procs decide access (Manager to mark a template; Viewer on the source and read on
 * every part asked for to clone it).
 */

export async function setProjectTemplate(
  input: SetProjectTemplateInput,
  actorUserId: number,
): Promise<ProjectTemplateRow> {
  const parsed = setProjectTemplateInput.parse(input);
  const rows = await execProc("usp_Project_SetTemplate", {
    ActorUserId: actorUserId,
    ProjectId: parsed.projectId,
    IsTemplate: parsed.isTemplate,
    RowVer: parsed.rowVer,
  });
  return projectTemplateRowSchema.parse(rows[0]);
}

export async function cloneProject(
  input: CloneProjectInput,
  actorUserId: number,
): Promise<ClonedProjectRow> {
  const parsed = cloneProjectInput.parse(input);
  const rows = await execProc("usp_Project_Clone", {
    ActorUserId: actorUserId,
    SourceProjectId: parsed.sourceProjectId,
    Name: parsed.name,
    StartDate: parsed.startDate,
    IncludeJson: cloneIncludeJson(parsed.include),
  });
  if (!rows[0]) throw new AppError("INTERNAL", "The new project was not reported");
  return clonedProjectRowSchema.parse(rows[0]);
}

/** The projects "New from template" offers: every one the actor can read, templates first. */
export async function listCloneSources(actorUserId: number): Promise<CloneSource[]> {
  return cloneSources(await listAllProjects(actorUserId));
}
