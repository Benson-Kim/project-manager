"use server";

import { action } from "@/lib/action";
import {
  createPerson,
  listPeople,
  mergePeople,
  offboardPerson,
  previewOffboard,
  updatePerson,
} from "../repository/people";
import {
  createPersonInput,
  listPeopleInput,
  mergePeopleInput,
  offboardInput,
  personIdInput,
  updatePersonInput,
} from "../schemas/person";

const DIRECTORY = "/settings/people";

/** The directory as the actor may see it; the proc masks emails and rates. */
export const listPeopleAction = action({
  name: "people.list",
  schema: listPeopleInput,
  permission: "people:read",
  licence: "read",
  handler: (input, ctx) => listPeople(input, ctx.session.userId),
});

/** An administrator or a project manager adds someone; the proc refuses anyone else. */
export const createPersonAction = action({
  name: "people.create",
  schema: createPersonInput,
  permission: "people:create",
  revalidate: [DIRECTORY],
  handler: (input, ctx) => createPerson(input, ctx.session.userId),
});

/** An administrator, or the person themselves for their own name; the proc decides. */
export const updatePersonAction = action({
  name: "people.update",
  schema: updatePersonInput,
  permission: "people:update",
  revalidate: [DIRECTORY],
  handler: (input, ctx) => updatePerson(input, ctx.session.userId),
});

export const mergePeopleAction = action({
  name: "people.merge",
  schema: mergePeopleInput,
  permission: "admin:people",
  revalidate: [DIRECTORY],
  handler: (input, ctx) => mergePeople(input, ctx.session.userId),
});

export const previewOffboardAction = action({
  name: "people.previewOffboard",
  schema: personIdInput,
  permission: "admin:people",
  licence: "read",
  handler: (input, ctx) => previewOffboard(input.personId, ctx.session.userId),
});

export const offboardPersonAction = action({
  name: "people.offboard",
  schema: offboardInput,
  permission: "admin:people",
  revalidate: [DIRECTORY, "/settings/users"],
  handler: (input, ctx) => offboardPerson(input, ctx.session.userId),
});
