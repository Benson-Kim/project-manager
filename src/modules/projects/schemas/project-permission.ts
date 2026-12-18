import { z } from "zod";
import { OVERRIDABLE_MODULES, OVERRIDE_VERBS } from "@/lib/auth/rbac";
import { ACCESS_LEVELS } from "@/lib/auth/types";

/**
 * One person's permission overrides in one project (ADR-0024), as the team's
 * cog saves them: only the differences from their access level, and the level
 * itself when that changed (ADR-0099). The proc (dbo.usp_ProjectPermission_Set) checks the same rules and who may save.
 */
export const permissionOverrideInput = z.object({
  module: z.enum(OVERRIDABLE_MODULES),
  verb: z.enum(OVERRIDE_VERBS),
  allowed: z.boolean(),
});

export const setProjectPermissionsInput = z
  .object({
    projectId: z.coerce.number().int().positive(),
    userId: z.coerce.number().int().positive(),
    overrides: z
      .array(permissionOverrideInput)
      .max(OVERRIDABLE_MODULES.length * OVERRIDE_VERBS.length),
    /** The new level for every title the person holds here; left out, no title is touched. */
    accessLevel: z.enum(ACCESS_LEVELS).optional(),
  })
  .refine(
    (input) =>
      new Set(input.overrides.map((o) => `${o.module}:${o.verb}`)).size === input.overrides.length,
    { path: ["overrides"], message: "Each section and action can be set only once" },
  )
  .refine(
    (input) => {
      const deniedReads = new Set(
        input.overrides.filter((o) => o.verb === "read" && !o.allowed).map((o) => o.module),
      );
      return !input.overrides.some(
        (o) => o.verb !== "read" && o.allowed && deniedReads.has(o.module),
      );
    },
    {
      path: ["overrides"],
      message: "Write overrides cannot be granted when section view is denied",
    },
  );

export type SetProjectPermissionsInput = z.input<typeof setProjectPermissionsInput>;
