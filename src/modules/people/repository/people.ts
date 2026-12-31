import { execProc } from "@/lib/db";
import { AppError } from "@/lib/errors";
import {
  createPersonInput,
  listPeopleInput,
  mergePeopleInput,
  offboardInput,
  offboardPreviewRowSchema,
  personRowSchema,
  personWriteResultSchema,
  updatePersonInput,
  type CreatePersonInput,
  type ListPeopleInput,
  type MergePeopleInput,
  personChoiceSchema,
  type OffboardInput,
  type OffboardPreviewRow,
  type Person,
  type PersonChoice,
  type PersonWriteResult,
  type UpdatePersonInput,
} from "../schemas/person";

/**
 * The person directory, through stored procedures only. The procs decide who may see an email
 * address or a rate, and who may add, change, merge or offboard anyone; this layer only maps.
 */

export async function listPeople(input: ListPeopleInput, actorUserId: number): Promise<Person[]> {
  const { search, includeInactive } = listPeopleInput.parse(input);
  const rows = await execProc("usp_Person_List", {
    ActorUserId: actorUserId,
    Search: search,
    IncludeInactive: includeInactive,
  });
  return rows.map((row) => personRowSchema.parse(row));
}

/** Everyone the actor may pick, uncapped, with what tells namesakes apart. */
export async function listPersonChoices(actorUserId: number): Promise<PersonChoice[]> {
  const rows = await execProc("usp_Person_ListChoices", { ActorUserId: actorUserId });
  return rows.map((row) => personChoiceSchema.parse(row));
}

export async function getPerson(personId: number, actorUserId: number): Promise<Person> {
  const rows = await execProc("usp_Person_GetById", {
    ActorUserId: actorUserId,
    PersonId: personId,
  });
  if (!rows[0]) throw new AppError("NOT_FOUND", "Person not found");
  return personRowSchema.parse(rows[0]);
}

const writeResult = (rows: unknown[]): PersonWriteResult => {
  if (!rows[0]) throw new AppError("NOT_FOUND", "Person not found");
  return personWriteResultSchema.parse(rows[0]);
};

export async function createPerson(
  input: CreatePersonInput,
  actorUserId: number,
): Promise<PersonWriteResult> {
  const p = createPersonInput.parse(input);
  const rows = await execProc("usp_Person_Create", {
    ActorUserId: actorUserId,
    DisplayName: p.displayName,
    Email: p.email,
    IsExternal: p.isExternal,
    RoleTitle: p.roleTitle,
    Department: p.department,
    DefaultWeeklyHours: p.defaultWeeklyHours,
    DefaultHourlyRate: p.defaultHourlyRate,
    ReuseByName: p.reuseByName,
  });
  return writeResult(rows);
}

export async function updatePerson(
  input: UpdatePersonInput,
  actorUserId: number,
): Promise<PersonWriteResult> {
  const p = updatePersonInput.parse(input);
  const rows = await execProc("usp_Person_Update", {
    ActorUserId: actorUserId,
    DisplayName: p.displayName,
    Email: p.email,
    IsExternal: p.isExternal,
    RoleTitle: p.roleTitle,
    Department: p.department,
    DefaultWeeklyHours: p.defaultWeeklyHours,
    DefaultHourlyRate: p.defaultHourlyRate,
    PersonId: p.personId,
    RowVer: p.rowVer,
  });
  return rows[0]
    ? personWriteResultSchema.parse(rows[0])
    : { personId: p.personId, rowVer: p.rowVer };
}

export async function mergePeople(
  input: MergePeopleInput,
  actorUserId: number,
): Promise<{ personId: number }> {
  const p = mergePeopleInput.parse(input);
  await execProc("usp_Person_Merge", {
    ActorUserId: actorUserId,
    SourcePersonId: p.sourcePersonId,
    TargetPersonId: p.targetPersonId,
    RowVer: p.rowVer,
  });
  return { personId: p.targetPersonId };
}

export async function previewOffboard(
  personId: number,
  actorUserId: number,
): Promise<OffboardPreviewRow[]> {
  const rows = await execProc("usp_Person_PreviewOffboard", {
    ActorUserId: actorUserId,
    PersonId: personId,
  });
  return rows.map((row) => offboardPreviewRowSchema.parse(row));
}

export async function offboardPerson(
  input: OffboardInput,
  actorUserId: number,
): Promise<{ personId: number }> {
  const p = offboardInput.parse(input);
  await execProc("usp_Person_Offboard", {
    ActorUserId: actorUserId,
    PersonId: p.personId,
    Reassignments: JSON.stringify(
      p.reassignments.map((r) => ({
        projectId: r.projectId,
        replacementPersonId: r.replacementPersonId,
      })),
    ),
    DeactivateUser: p.deactivateUser,
    RowVer: p.rowVer,
  });
  return { personId: p.personId };
}

export async function managesAnyProject(actorUserId: number): Promise<boolean> {
  const rows = await execProc<{ ActorAccess: string | null }>("usp_Project_ListOptions", {
    ActorUserId: actorUserId,
  });
  return rows.some((row) => row.ActorAccess === "Manager");
}
