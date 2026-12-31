import { z } from "zod";
import { execProc } from "@/lib/db";
import {
  PROJECT_FIELDS,
  fieldLabelSchema,
  type FieldLabel,
  type SaveFieldNamesInput,
} from "../schemas/field-label";

const builtInJson = JSON.stringify(PROJECT_FIELDS.map(({ key, name }) => ({ key, name })));

/** The fields someone has named; the others keep their original names. */
export async function listFieldLabels(actorUserId: number): Promise<FieldLabel[]> {
  const rows = await execProc("usp_ProjectFieldLabel_List", { ActorUserId: actorUserId });
  return z.array(fieldLabelSchema).parse(rows);
}

export async function saveFieldNames(
  input: SaveFieldNamesInput,
  actorUserId: number,
): Promise<FieldLabel[]> {
  const rows = await execProc("usp_ProjectFieldLabel_Save", {
    LabelsJson: JSON.stringify(input.fields),
    BuiltInJson: builtInJson,
    ActorUserId: actorUserId,
  });
  return z.array(fieldLabelSchema).parse(rows);
}
