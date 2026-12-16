import { z } from "zod";
import { STICKY_POS_MAX } from "@/lib/sticky/palette";
import {
  CROSS_LINK_ANCHOR_KINDS,
  CROSS_LINK_MODULES,
  MAX_ENDPOINT_LABEL_LEN,
  MAX_LINK_NOTE_LEN,
  MAX_LINK_TITLE_LEN,
  STICKY_COLORS,
  isSameEndpoint,
  locationAnchorSchema,
  type CrossLinkAnchorKind,
  type CrossLinkModuleKey,
  type LocationAnchor,
  type StickyColor,
} from "./location";
import { passageSchema, type Passage } from "./passage";

const CONTROL_CHARS_SINGLE = /[\u0000-\u001F\u007F]/g;
const CONTROL_CHARS_MULTI = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const HTML_TAG_REGEX = /<[a-z!/]/i;

export function normalizePlainText(raw: string, multiline = false): string {
  const cleaned = multiline
    ? raw.replace(CONTROL_CHARS_MULTI, "")
    : raw.replace(CONTROL_CHARS_SINGLE, " ");
  return cleaned.trim();
}

export function plainTextRequired(maxLen: number, multiline = false) {
  return z
    .string()
    .transform((s) => normalizePlainText(s, multiline))
    .refine((s) => s.length >= 1, { message: "Required" })
    .refine((s) => s.length <= maxLen, { message: `Use ${maxLen} characters or fewer` })
    .refine((s) => !HTML_TAG_REGEX.test(s), { message: "HTML is not allowed" });
}

export function plainTextOptional(maxLen: number, multiline = false) {
  return z
    .string()
    .nullable()
    .optional()
    .transform((s) => {
      if (s === null || s === undefined) return null;
      const clean = normalizePlainText(s, multiline);
      return clean.length > 0 ? clean : null;
    })
    .refine((s) => s === null || s.length <= maxLen, {
      message: `Use ${maxLen} characters or fewer`,
    })
    .refine((s) => s === null || !HTML_TAG_REGEX.test(s), { message: "HTML is not allowed" });
}

export const endpointWithLabelSchema = locationAnchorSchema.extend({
  label: plainTextRequired(MAX_ENDPOINT_LABEL_LEN, false),
  /** The words the end was made from, when it was made from a selection (ADR-0074 §3.6). */
  passage: passageSchema.nullable().optional(),
});

export type EndpointWithLabel = z.infer<typeof endpointWithLabelSchema>;

/**
 * Where a sticky note sits on the screen it belongs to: pixels from the top left of that page's
 * own area. A sticky saved before anyone placed it starts at the top left and is seated by the
 * page that shows it.
 */
export const stickyPlace = z.coerce.number().int().min(0).max(STICKY_POS_MAX).default(0);

const wordsOffset = z.number().int().min(-STICKY_POS_MAX).max(STICKY_POS_MAX);

/** An end of a link, with the place on its own screen where it was dropped. */
export const placedEndpointSchema = endpointWithLabelSchema.extend({
  posX: stickyPlace,
  posY: stickyPlace,
});

export type PlacedEndpoint = z.infer<typeof placedEndpointSchema>;

export const crossLinkSideSchema = z.enum(["A", "B"]);

export type CrossLinkSide = z.infer<typeof crossLinkSideSchema>;

export const createCrossLinkInput = z
  .object({
    endA: placedEndpointSchema,
    endB: placedEndpointSchema,
    linkTitle: plainTextRequired(MAX_LINK_TITLE_LEN, false),
    noteText: plainTextOptional(MAX_LINK_NOTE_LEN, true),
    color: z.enum(STICKY_COLORS).default("yellow"),
  })
  .superRefine((val, ctx) => {
    if (isSameEndpoint(val.endA, val.endB)) {
      ctx.addIssue({
        code: "custom",
        path: ["endB"],
        message: "Choose two different places to link",
      });
    }
  });

export type CreateCrossLinkInput = z.input<typeof createCrossLinkInput>;

export const updateCrossLinkInput = z
  .object({
    crossLinkId: z.number().int().positive(),
    linkTitle: plainTextRequired(MAX_LINK_TITLE_LEN, false),
    noteText: plainTextOptional(MAX_LINK_NOTE_LEN, true),
    color: z.enum(STICKY_COLORS).default("yellow"),
    side: crossLinkSideSchema.optional(),
    posX: stickyPlace.optional(),
    posY: stickyPlace.optional(),
    /** How far from the end of its words this side's note was put (ADR-0074 §3.7); needs `side`. */
    fromWords: z.object({ x: wordsOffset, y: wordsOffset }).optional(),
    /** This side's note folded to a mark in its place (ADR-0074 §3.6); needs `side`. */
    hidden: z.boolean().optional(),
    rowVer: z.coerce.number().int().positive(),
  })
  .refine((val) => val.hidden === undefined || val.side !== undefined, {
    path: ["side"],
    message: "Say which end to hide",
  })
  .refine((val) => val.fromWords === undefined || val.side !== undefined, {
    path: ["side"],
    message: "Say which end to move",
  });

export type UpdateCrossLinkInput = z.input<typeof updateCrossLinkInput>;

export const deleteCrossLinkInput = z.object({
  crossLinkId: z.number().int().positive(),
  rowVer: z.coerce.number().int().positive(),
});

export type DeleteCrossLinkInput = z.input<typeof deleteCrossLinkInput>;

export const getCrossLinkInput = z.object({
  crossLinkId: z.number().int().positive(),
});

const SQL_INT_MAX = 2_147_483_647;

export const listCrossLinksInput = z.object({
  moduleKey: locationAnchorSchema.shape.moduleKey,
  projectId: z.number().int().positive().max(SQL_INT_MAX).nullable(),
  entityId: z.number().int().positive().max(SQL_INT_MAX).nullable(),
});

export const isoDateTimeParser = z
  .union([z.date(), z.string()])
  .transform((v) => (v instanceof Date ? v.toISOString() : v));

export const positiveRowVerParser = z.coerce.number().int().positive();

export const crossLinkDbRowSchema = z.object({
  CrossLinkId: z.number().int().positive(),
  Side: z.enum(["A", "B"]).optional(),
  EndAModule: z.enum(CROSS_LINK_MODULES),
  EndAProjectId: z.number().int().positive().nullable(),
  EndAEntityId: z.number().int().positive().nullable(),
  EndASubEntityId: z.number().int().positive().nullable(),
  EndAAnchorKind: z.enum(CROSS_LINK_ANCHOR_KINDS),
  EndAAnchorKey: z.string().nullable(),
  EndALabel: z.string(),
  EndBModule: z.enum(CROSS_LINK_MODULES),
  EndBProjectId: z.number().int().positive().nullable(),
  EndBEntityId: z.number().int().positive().nullable(),
  EndBSubEntityId: z.number().int().positive().nullable(),
  EndBAnchorKind: z.enum(CROSS_LINK_ANCHOR_KINDS),
  EndBAnchorKey: z.string().nullable(),
  EndBLabel: z.string(),
  EndAPosX: z.coerce.number().int(),
  EndAPosY: z.coerce.number().int(),
  EndBPosX: z.coerce.number().int(),
  EndBPosY: z.coerce.number().int(),
  EndAQuote: z.string().nullable().optional(),
  EndAQuotePrefix: z.string().nullable().optional(),
  EndAQuoteSuffix: z.string().nullable().optional(),
  EndAHidden: z.boolean().optional().default(false),
  EndAWordsX: z.coerce.number().int().nullable().default(null),
  EndAWordsY: z.coerce.number().int().nullable().default(null),
  EndBQuote: z.string().nullable().optional(),
  EndBQuotePrefix: z.string().nullable().optional(),
  EndBQuoteSuffix: z.string().nullable().optional(),
  EndBHidden: z.boolean().optional().default(false),
  EndBWordsX: z.coerce.number().int().nullable().default(null),
  EndBWordsY: z.coerce.number().int().nullable().default(null),
  LinkTitle: z.string(),
  NoteText: z.string().nullable(),
  Color: z.enum(STICKY_COLORS),
  CreatedBy: z.number().int().positive(),
  CreatedAtUtc: isoDateTimeParser,
  UpdatedAtUtc: isoDateTimeParser.nullable(),
  RowVer: positiveRowVerParser,
});

export interface CrossLinkEndpointDto extends LocationAnchor {
  label: string;
  href: string;
  posX: number;
  posY: number;
  /** The words this end was made from, or null for the whole place. */
  passage: Passage | null;
  /** How far the note was put from the end of those words, or null when nobody has moved it. */
  fromWords: { x: number; y: number } | null;
  /** This end's note is folded to a mark in its place. */
  hidden: boolean;
}

export interface CrossLinkItem {
  crossLinkId: number;
  side: CrossLinkSide;
  here: CrossLinkEndpointDto;
  there: CrossLinkEndpointDto;
  endA: CrossLinkEndpointDto;
  endB: CrossLinkEndpointDto;
  linkTitle: string;
  noteText: string | null;
  color: StickyColor;
  createdBy: number;
  createdAtUtc: string;
  updatedAtUtc: string | null;
  rowVer: number;
}

export type CrossLinkDbRow = {
  CrossLinkId: number;
  Side?: "A" | "B";
  EndAModule: CrossLinkModuleKey;
  EndAProjectId: number | null;
  EndAEntityId: number | null;
  EndASubEntityId: number | null;
  EndAAnchorKind: CrossLinkAnchorKind;
  EndAAnchorKey: string | null;
  EndALabel: string;
  EndBModule: CrossLinkModuleKey;
  EndBProjectId: number | null;
  EndBEntityId: number | null;
  EndBSubEntityId: number | null;
  EndBAnchorKind: CrossLinkAnchorKind;
  EndBAnchorKey: string | null;
  EndBLabel: string;
  EndAPosX: number;
  EndAPosY: number;
  EndBPosX: number;
  EndBPosY: number;
  EndAQuote?: string | null;
  EndAQuotePrefix?: string | null;
  EndAQuoteSuffix?: string | null;
  EndAHidden?: boolean;
  EndAWordsX?: number | null;
  EndAWordsY?: number | null;
  EndBQuote?: string | null;
  EndBQuotePrefix?: string | null;
  EndBQuoteSuffix?: string | null;
  EndBHidden?: boolean;
  EndBWordsX?: number | null;
  EndBWordsY?: number | null;
  LinkTitle: string;
  NoteText: string | null;
  Color: StickyColor;
  CreatedBy: number;
  CreatedAtUtc: Date | string;
  UpdatedAtUtc: Date | string | null;
  RowVer: number | string;
};
