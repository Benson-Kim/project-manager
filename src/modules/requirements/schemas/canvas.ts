import { z } from "zod";
import {
  HEX_COLOUR,
  LINE_ATTACH,
  LINE_ENDS,
  LINE_PATTERNS,
  LINE_SHAPES,
  LINE_SIDES,
  connectorStyleSchema,
} from "@/lib/connector-style";
import { rowVerSchema } from "@/modules/projects/schemas/project";
import { LANE_NAME_MAX, type SwimLanes } from "../canvas/swimlanes";
import { idSchema } from "./requirement-link";
import { requirementTypeSchema } from "./requirement-types";

const itemKindSchema = z.enum(["Requirement", "Wbs"]);
export const positionSchema = z.int32().nullable();

export const canvasSummarySchema = z.object({
  RequirementCanvasId: z.number().int(),
  Name: z.string(),
  KeyDeliverableId: z.number().int().nullable(),
  NodeCount: z.number().int(),
  RowVer: rowVerSchema,
  LanesJson: z.string().nullable(),
});
export type CanvasSummary = z.infer<typeof canvasSummarySchema>;

/** What usp_RequirementCanvas_SetLanes answers: the project, and the RowVer the next lane write needs. */
export const canvasLanesWrittenSchema = z.object({
  ProjectId: z.number().int(),
  RowVer: rowVerSchema,
});

/** Title and Summary are cut to 400 characters for display: an edit reads the row by id. */
export const canvasItemSchema = z.object({
  Kind: itemKindSchema,
  ItemId: z.number().int(),
  Ref: z.string(),
  Type: z.union([requirementTypeSchema, z.literal("WBS")]),
  Title: z.string(),
  Summary: z.string().nullable(),
  Status: z.string().nullable(),
  ParentId: z.number().int().nullable(),
  OnCanvas: z.boolean(),
  X: positionSchema,
  Y: positionSchema,
  IsCollapsed: z.boolean(),
  OwnerName: z.string().nullish(),
});
export type CanvasItem = z.infer<typeof canvasItemSchema>;

export const canvasLinkSchema = z.object({
  UpstreamKind: itemKindSchema,
  UpstreamId: z.number().int(),
  DownstreamId: z.number().int(),
  LinkStatus: z.enum(["Proposed", "Active"]),
  RowVer: rowVerSchema,
  LineShape: z.enum(LINE_SHAPES).nullish(),
  LinePattern: z.enum(LINE_PATTERNS).nullish(),
  StartEnd: z.enum(LINE_ENDS).nullish(),
  EndEnd: z.enum(LINE_ENDS).nullish(),
  LineWeight: z.number().int().min(1).max(6).nullish(),
  LineColour: z.string().regex(HEX_COLOUR).nullish().catch(null),
  Attach: z.enum(LINE_ATTACH).nullish(),
  SourceSide: z.enum(LINE_SIDES).nullish(),
  TargetSide: z.enum(LINE_SIDES).nullish(),
  Jumps: z.boolean().nullish(),
  BranchFromId: z.number().int().nullish(),
  BranchAt: z.number().int().min(0).max(100).nullish(),
});
export type CanvasLink = z.infer<typeof canvasLinkSchema>;

export const CANVAS_NAME_MAX = 120;
export const CANVAS_MOVE_MAX = 2000;

const nameSchema = z.string().trim().min(1).max(CANVAS_NAME_MAX);
const nodeRefShape = { kind: itemKindSchema, itemId: idSchema };
const hasWholePosition = (v: { x: number | null; y: number | null }) =>
  (v.x === null) === (v.y === null);

/** A canvas moves at most CANVAS_MOVE_MAX cards at once, so it holds no more than that in lanes. */
export const SWIM_LANE_MAX = CANVAS_MOVE_MAX;

const LANE_ID_NUMBER = /^lane-(\d+)$/;

const laneSchema = z.object({
  id: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(LANE_NAME_MAX),
});

export const cardKeySchema = z.string().regex(/^(Requirement|Wbs):\d{1,10}$/);

/**
 * The stored lane arrangement. Strict, because a document that passes is trusted by the model:
 * ids are unique, every card sits in a lane that exists, and no lane id is ahead of the counter
 * that issues the next one.
 */
export const swimLanesSchema = z
  .object({
    lanes: z.array(laneSchema).max(SWIM_LANE_MAX),
    assignment: z
      .record(cardKeySchema, z.string().min(1).max(40))
      .refine((a) => Object.keys(a).length <= SWIM_LANE_MAX),
    issued: z.int().min(0).max(2_000_000_000),
  })
  .superRefine((state, ctx) => {
    const ids = new Set(state.lanes.map((lane) => lane.id));
    if (ids.size !== state.lanes.length) {
      ctx.addIssue({ code: "custom", path: ["lanes"], message: "Lane ids must be unique" });
    }
    if (state.issued < state.lanes.length) {
      ctx.addIssue({ code: "custom", path: ["issued"], message: "Counter behind the lanes" });
    }
    const ahead = state.lanes.some((lane) => {
      const issuedNumber = LANE_ID_NUMBER.exec(lane.id)?.[1];
      return issuedNumber !== undefined && Number(issuedNumber) > state.issued;
    });
    if (ahead) {
      ctx.addIssue({
        code: "custom",
        path: ["lanes"],
        message: "A lane id is ahead of the counter",
      });
    }
    for (const [card, lane] of Object.entries(state.assignment)) {
      if (!ids.has(lane)) {
        ctx.addIssue({ code: "custom", path: ["assignment", card], message: "No such lane" });
      }
    }
  });

/** What a canvas row stores, read back: a bad or missing document is no lanes, never an error. */
export function parseSwimLanes(json: string | null): SwimLanes | null {
  if (json === null) return null;
  try {
    const parsed = swimLanesSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const createCanvasInput = z.object({
  projectId: idSchema,
  name: nameSchema,
  keyDeliverableId: idSchema.nullable().default(null),
});

/** keyDeliverableId is required here: a missing value must not read as taking the canvas off its WBS item. */
export const updateCanvasInput = z.object({
  canvasId: idSchema,
  name: nameSchema,
  keyDeliverableId: idSchema.nullable(),
  rowVer: rowVerSchema,
});

export const deleteCanvasInput = z.object({ canvasId: idSchema, rowVer: rowVerSchema });

/** lanes is required: only an explicit null takes the canvas out of swim lane mode. */
export const setCanvasLanesInput = z.object({
  canvasId: idSchema,
  rowVer: rowVerSchema,
  lanes: swimLanesSchema.nullable(),
});

export const addCanvasNodeInput = z
  .object({
    canvasId: idSchema,
    ...nodeRefShape,
    x: positionSchema.default(null),
    y: positionSchema.default(null),
  })
  .refine(hasWholePosition);

/** Every key is required: an omitted x is refused, and only an explicit null clears a position. */
export const moveCanvasNodesInput = z.object({
  canvasId: idSchema,
  nodes: z
    .array(
      z
        .object({ ...nodeRefShape, x: positionSchema, y: positionSchema, isCollapsed: z.boolean() })
        .refine(hasWholePosition),
    )
    .max(CANVAS_MOVE_MAX),
});

export const removeCanvasNodeInput = z.object({ canvasId: idSchema, ...nodeRefShape });

export const allocateRequirementInput = z.object({
  requirementId: idSchema,
  keyDeliverableId: idSchema,
});

/** rowVer is the allocation's, as usp_RequirementCanvas_Links sends it on a WBS link. */
export const unallocateRequirementInput = allocateRequirementInput.extend({
  rowVer: rowVerSchema,
});

export const setCanvasLinkStyleInput = z
  .object({
    canvasId: idSchema,
    upstreamKind: itemKindSchema,
    upstreamId: idSchema,
    downstreamId: idSchema,
    style: connectorStyleSchema,
    branchFromId: idSchema.nullable(),
    branchAt: z.number().int().min(0).max(100).nullable(),
  })
  .strict()
  .refine((v) => v.branchAt === null || v.branchFromId !== null)
  .refine((v) => v.branchFromId !== v.downstreamId);

export type CanvasNodeRef = { kind: z.infer<typeof itemKindSchema>; itemId: number };
export type CreateCanvasInput = z.output<typeof createCanvasInput>;
export type UpdateCanvasInput = z.output<typeof updateCanvasInput>;
export type DeleteCanvasInput = z.output<typeof deleteCanvasInput>;
export type SetCanvasLanesInput = z.output<typeof setCanvasLanesInput>;
export type AddCanvasNodeInput = z.output<typeof addCanvasNodeInput>;
export type MoveCanvasNodesInput = z.output<typeof moveCanvasNodesInput>;
export type SetCanvasLinkStyleInput = z.output<typeof setCanvasLinkStyleInput>;
export type RemoveCanvasNodeInput = z.output<typeof removeCanvasNodeInput>;
export type AllocateRequirementInput = z.output<typeof allocateRequirementInput>;
