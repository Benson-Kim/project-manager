import type { z } from "zod";
import { execProc } from "@/lib/db";
import {
  createPersonInput,
  deletePersonInput,
  listPeopleInput,
  personRowSchema,
  updatePersonInput,
  type CreatePersonInput,
  type DeletePersonInput,
  type Person,
  type UpdatePersonInput,
} from "../schemas/person";

/** The people directory — stored procedures only; the procs hold who may change whom. */

export async function listPeople(
  actorUserId: number,
  input: z.input<typeof listPeopleInput> = {},
): Promise<Person[]> {
  const { search, includeInactive } = listPeopleInput.parse(input);
  const rows = await execProc("usp_Person_List", {
    ActorUserId: actorUserId,
    Search: search ?? null,
    IncludeInactive: includeInactive,
  });
  return rows.map((row) => personRowSchema.parse(row));
}

/** Adds someone; a name already in the list comes back instead of a second copy. */
export async function createPerson(input: CreatePersonInput, actorUserId: number): Promise<Person> {
  const { name, email } = createPersonInput.parse(input);
  const rows = await execProc("usp_Person_Create", {
    DisplayName: name,
    Email: email,
    ActorUserId: actorUserId,
  });
  return personRowSchema.parse(rows[0]);
}

export async function updatePerson(input: UpdatePersonInput, actorUserId: number): Promise<Person> {
  const { personId, name, email, isActive, rowVer } = updatePersonInput.parse(input);
  const rows = await execProc("usp_Person_Update", {
    PersonId: personId,
    DisplayName: name,
    Email: email,
    IsActive: isActive,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
  return personRowSchema.parse(rows[0]);
}

export async function deletePerson(
  input: DeletePersonInput,
  actorUserId: number,
): Promise<{ personId: number }> {
  const { personId, rowVer } = deletePersonInput.parse(input);
  await execProc("usp_Person_Delete", {
    PersonId: personId,
    RowVer: rowVer,
    ActorUserId: actorUserId,
  });
  return { personId };
}
