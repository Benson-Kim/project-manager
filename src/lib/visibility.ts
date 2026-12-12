import { z } from "zod";

export const VISIBILITY_SCOPES = ["Internal", "Shared"] as const;
export type VisibilityScope = (typeof VISIBILITY_SCOPES)[number];

export const visibilityScopeSchema = z.enum(VISIBILITY_SCOPES);

/** Visibility choices available to the current project member. */
export function allowedVisibilityScopes(isExternal: boolean): readonly VisibilityScope[] {
  return isExternal ? (["Shared"] as const) : VISIBILITY_SCOPES;
}
