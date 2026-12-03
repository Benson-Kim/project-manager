import { z } from "zod";
import { MAX_ROWS } from "@/modules/transfer/envelope";
import { moscowSchema } from "../schemas/moscow";
import { MAX_REQUIREMENT_LENGTH } from "../schemas/requirement";
import { MAX_CRITERIA_LENGTH, MAX_ESTIMATE_DAYS } from "../schemas/requirement-planning";
import { requirementTypeSchema } from "../schemas/requirement-types";

export const REQUIREMENTS_SCHEMA_VERSION = 1;

export const MAX_LINKS_PER_ROW = 200;

const uid = z.guid();

const requirementEntry = z.strictObject({
  uid,
  type: requirementTypeSchema,
  parentUid: uid.nullable(),
  requirement: z.string().trim().min(1).max(MAX_REQUIREMENT_LENGTH),
  isMet: z.boolean(),
  moscow: moscowSchema.nullable(),
  acceptanceCriteria: z.string().max(MAX_CRITERIA_LENGTH).nullable(),
  estimateDays: z.number().min(0).max(MAX_ESTIMATE_DAYS).nullable(),
  validatesUids: z.array(uid).max(MAX_LINKS_PER_ROW),
});

/** What a requirements file carries: rows, their parents and their trace links, all by key. */
export const requirementsPayloadSchema = z.strictObject({
  requirements: z.array(requirementEntry).max(MAX_ROWS),
});

export type RequirementEntry = z.infer<typeof requirementEntry>;
export type RequirementsPayload = z.infer<typeof requirementsPayloadSchema>;
