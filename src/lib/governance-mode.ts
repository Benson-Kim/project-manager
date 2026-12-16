import { z } from "zod";

/** What a project runs under: the product as it always was, or the PRINCE2 surfaces as well. */
export const GOVERNANCE_MODES = ["Standard", "PRINCE2"] as const;

export type GovernanceMode = (typeof GOVERNANCE_MODES)[number];

export const governanceModeSchema = z.enum(GOVERNANCE_MODES);

/**
 * A project row's mode, as the project procs return it. A row read before migration 116, or by a
 * proc that does not select the column, counts as Standard: the extra surfaces stay hidden rather
 * than a missing column becoming an error.
 */
export const projectGovernanceModeColumn = z.preprocess(
  (value) => value ?? "Standard",
  governanceModeSchema,
);
