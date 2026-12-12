"use server";

import { action } from "@/lib/action";
import { createPerson, deletePerson, listPeople, updatePerson } from "../repository/people";
import {
  createPersonInput,
  deletePersonInput,
  listPeopleInput,
  updatePersonInput,
} from "../schemas/person";

/**
 * The people directory (ADR-0089). Reading and adding go with reading and adding to-dos, since
 * people are added from the to-do's assignee picker; the procs decide who may change or remove
 * whom (an Admin, or whoever added them; an account's person is changed under Users).
 */
export const listPeopleAction = action({
  name: "people.list",
  schema: listPeopleInput,
  permission: "todo-items:read",
  licence: "read",
  handler: (input, ctx) => listPeople(ctx.session.userId, input),
});

export const createPersonAction = action({
  name: "people.create",
  schema: createPersonInput,
  permission: "todo-items:create",
  handler: (input, ctx) => createPerson(input, ctx.session.userId),
});

export const updatePersonAction = action({
  name: "people.update",
  schema: updatePersonInput,
  permission: "todo-items:create",
  handler: (input, ctx) => updatePerson(input, ctx.session.userId),
});

export const deletePersonAction = action({
  name: "people.delete",
  schema: deletePersonInput,
  permission: "todo-items:create",
  handler: (input, ctx) => deletePerson(input, ctx.session.userId),
});
