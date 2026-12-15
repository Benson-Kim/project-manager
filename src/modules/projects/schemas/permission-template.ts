import { z } from "zod";
import {
  OVERRIDABLE_MODULES,
  OVERRIDE_VERBS,
  type OverridableModule,
  type PermissionOverride,
} from "@/lib/auth/rbac";
import { ACCESS_LEVELS, type AccessLevel } from "@/lib/auth/types";
import { rowVerSchema } from "./project";

const templateOverrideJsonSchema = z.object({
  module: z.string().optional(),
  Module: z.string().optional(),
  verb: z.enum(OVERRIDE_VERBS).optional(),
  Verb: z.enum(OVERRIDE_VERBS).optional(),
  allowed: z.coerce.boolean().optional(),
  Allowed: z.coerce.boolean().optional(),
});

const isOverridable = (module: string): module is OverridableModule =>
  (OVERRIDABLE_MODULES as readonly string[]).includes(module);

export const permissionTemplateRowSchema = z.object({
  PermissionTemplateId: z.number().int(),
  Name: z.string(),
  Description: z.string().nullable(),
  DefaultAccessLevel: z.enum(ACCESS_LEVELS),
  DefaultIsExternal: z.coerce.boolean(),
  OverridesJson: z.string().nullable().default("[]"),
  IsBuiltIn: z.coerce.boolean(),
  SortOrder: z.number().int(),
  RowVer: rowVerSchema,
});

export type PermissionTemplateRow = z.infer<typeof permissionTemplateRowSchema>;

/** Client-ready role preset parsed from app.PermissionTemplate. */
export interface PermissionTemplate {
  permissionTemplateId: number;
  name: string;
  description: string | null;
  defaultAccessLevel: AccessLevel;
  defaultIsExternal: boolean;
  overrides: PermissionOverride[];
  isBuiltIn: boolean;
  sortOrder: number;
}

/** Parses OverridesJson safely, dropping any module unknown to this build. */
export function parseTemplateOverrides(overridesJson: string | null): PermissionOverride[] {
  if (!overridesJson) return [];
  const raw = JSON.parse(overridesJson);
  const items = z.array(templateOverrideJsonSchema).parse(raw);
  const result: PermissionOverride[] = [];
  for (const item of items) {
    const mod = item.module ?? item.Module;
    const verb = item.verb ?? item.Verb;
    const allowed = item.allowed ?? item.Allowed;
    if (mod && isOverridable(mod) && verb && allowed !== undefined) {
      result.push({ module: mod, verb, allowed });
    }
  }
  return result;
}

/** Converts a DB row from usp_PermissionTemplate_List into a PermissionTemplate. */
export function toPermissionTemplate(row: PermissionTemplateRow): PermissionTemplate {
  return {
    permissionTemplateId: row.PermissionTemplateId,
    name: row.Name,
    description: row.Description,
    defaultAccessLevel: row.DefaultAccessLevel,
    defaultIsExternal: row.DefaultIsExternal,
    overrides: parseTemplateOverrides(row.OverridesJson),
    isBuiltIn: row.IsBuiltIn,
    sortOrder: row.SortOrder,
  };
}
