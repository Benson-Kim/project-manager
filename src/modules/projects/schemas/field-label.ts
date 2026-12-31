import { z } from "zod";
import { COLUMN_NAME_MAX } from "@/lib/custom-columns/kinds";
import { messages } from "@/lib/messages";
import { rowVerSchema } from "@/lib/schemas/row-ver";

/**
 * The four built-in yes/no fields of a project that can be renamed. The key never
 * changes; `name` is what a field reads as until someone names it.
 */
export const PROJECT_FIELDS = [
  { key: "DO", formName: "do", name: messages.projects.flagDo },
  { key: "DA", formName: "da", name: messages.projects.flagDa },
  { key: "DAS", formName: "das", name: messages.projects.flagDas },
  { key: "A1", formName: "a1", name: messages.projects.flagA1 },
] as const;

export type ProjectFieldKey = (typeof PROJECT_FIELDS)[number]["key"];

const keys = PROJECT_FIELDS.map((field) => field.key) as [ProjectFieldKey, ...ProjectFieldKey[]];
const originalName = new Map(PROJECT_FIELDS.map((field) => [field.key, field.name]));

const fieldName = z
  .string()
  .trim()
  .min(1, messages.projects.fieldNames.required)
  .max(COLUMN_NAME_MAX, messages.customColumns.tooLong(COLUMN_NAME_MAX));

export const fieldLabelSchema = z.object({
  FieldKey: z.enum(keys),
  Label: z.string(),
  RowVer: rowVerSchema,
});
export type FieldLabel = z.infer<typeof fieldLabelSchema>;

/** The names the four fields show. */
export function shownFieldNames(labels: readonly FieldLabel[]): Record<ProjectFieldKey, string> {
  const renamed = new Map(labels.map((label) => [label.FieldKey, label.Label]));
  return Object.fromEntries(
    PROJECT_FIELDS.map((field) => [field.key, renamed.get(field.key) ?? field.name]),
  ) as Record<ProjectFieldKey, string>;
}

/**
 * All four names, saved together: a null name is the original one, and `rowVer` is the version the
 * person loaded, null when the field had no name of its own.
 */
export const saveFieldNamesInput = z.strictObject({
  fields: z
    .array(
      z.strictObject({
        fieldKey: z.enum(keys),
        label: fieldName.nullable(),
        rowVer: rowVerSchema.nullable(),
      }),
    )
    .length(keys.length)
    .superRefine((fields, ctx) => {
      if (new Set(fields.map((field) => field.fieldKey)).size !== fields.length) {
        ctx.addIssue({ code: "custom", message: messages.errors.rejected });
        return;
      }
      const shown = fields.map((field) =>
        (field.label ?? originalName.get(field.fieldKey)!).toUpperCase(),
      );
      fields.forEach((_, index) => {
        if (shown.indexOf(shown[index]!) !== shown.lastIndexOf(shown[index]!))
          ctx.addIssue({
            code: "custom",
            message: messages.projects.fieldNames.duplicate,
            path: [index, "label"],
          });
      });
    }),
});
export type SaveFieldNamesInput = z.infer<typeof saveFieldNamesInput>;
