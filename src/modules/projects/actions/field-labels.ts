"use server";

import { action } from "@/lib/action";
import { saveFieldNames } from "../repository/field-labels";
import { saveFieldNamesInput } from "../schemas/field-label";

/** Name the four built-in project fields, for the whole installation (the proc checks who may). */
export const saveFieldNamesAction = action({
  name: "projects.fieldNames.save",
  schema: saveFieldNamesInput,
  permission: "projects:update",
  revalidate: ["/projects/new", "/projects/[id]"],
  handler: (input, ctx) => saveFieldNames(input, ctx.session.userId),
});
