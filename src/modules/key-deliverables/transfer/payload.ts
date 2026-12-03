import { z } from "zod";
import { MAX_ROWS } from "@/modules/transfer/envelope";
import { MAX_NOTE_LENGTH } from "../schemas/key-deliverable";
import { DEPENDENCY_TYPES, LAG_MAX_DAYS, LAG_MIN_DAYS } from "../schemas/wbs-dependencies";

export const WBS_SCHEMA_VERSION = 1;

const uid = z.guid();
const day = z.iso.date();
const label = z.string().max(255);

export const WBS_COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "gray"] as const;

const wbsEntry = z.strictObject({
  uid,
  parentUid: uid.nullable(),
  title: z.string().trim().min(1).max(4000),
  requestedDate: day.nullable(),
  startDate: day.nullable(),
  deadline: day.nullable(),
  actualDate: day.nullable(),
  priority: label.nullable(),
  status: label.nullable(),
  color: z.enum(WBS_COLORS).nullable(),
  isMilestone: z.boolean(),
  budget: z.number().min(0).nullable(),
  note: z.string().max(MAX_NOTE_LENGTH).nullable(),
});

const dependencyEntry = z.strictObject({
  predecessorUid: uid,
  successorUid: uid,
  type: z.enum(DEPENDENCY_TYPES),
  lagDays: z.number().int().min(LAG_MIN_DAYS).max(LAG_MAX_DAYS),
});

/** What a WBS file carries: the breakdown in sibling order, parents by key, and the links between items. */
export const wbsPayloadSchema = z.strictObject({
  items: z.array(wbsEntry).max(MAX_ROWS),
  dependencies: z.array(dependencyEntry).max(MAX_ROWS),
});

export type WbsEntry = z.infer<typeof wbsEntry>;
export type WbsDependencyEntry = z.infer<typeof dependencyEntry>;
export type WbsPayload = z.infer<typeof wbsPayloadSchema>;
