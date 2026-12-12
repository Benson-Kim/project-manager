import { z } from "zod";

/**
 * How a meeting's minutes are laid out on paper: version 1 of the layout JSON a meeting keeps in
 * app.Meeting.PrintLayoutJson and a print template keeps in app.MinutesPrintTemplate.LayoutJson.
 * One schema for both, strict at every level, so a key this version does not know is refused
 * rather than stored and ignored. Text is text: the renderer never reads any of it as HTML.
 */

export const LAYOUT_SECTION_KEYS = [
  "Attendance",
  "Agenda",
  "Summary",
  "AddedSections",
  "Conclusion",
  "CarryOver",
  "ActionItems",
] as const;
export type LayoutSectionKey = (typeof LAYOUT_SECTION_KEYS)[number];

export const LAYOUT_FIELD_KEYS = [
  "startDate",
  "time",
  "location",
  "chairedBy",
  "nextMeeting",
  "present",
  "apologies",
  "objective",
  "description",
  "dateReceived",
  "personResponsible",
  "dueDate",
  "status",
  "followUps",
] as const;
export type LayoutFieldKey = (typeof LAYOUT_FIELD_KEYS)[number];

export const PAGE_SIZES = ["A4", "Letter"] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const PAGE_ORIENTATIONS = ["portrait", "landscape"] as const;
export type PageOrientation = (typeof PAGE_ORIENTATIONS)[number];

export const LAYOUT_TYPEFACES = ["sans", "serif", "mono"] as const;
export type LayoutTypeface = (typeof LAYOUT_TYPEFACES)[number];
export const LAYOUT_TEXT_SIZES = ["small", "normal", "large"] as const;
export type LayoutTextSize = (typeof LAYOUT_TEXT_SIZES)[number];
export const LAYOUT_LINE_SPACINGS = ["tight", "normal", "relaxed"] as const;
export type LayoutLineSpacing = (typeof LAYOUT_LINE_SPACINGS)[number];
/** Theme colour tokens only: a layout never carries a colour value of its own. */
export const LAYOUT_HEADING_COLORS = ["ink", "accent", "blue", "green", "purple", "red"] as const;
export type LayoutHeadingColor = (typeof LAYOUT_HEADING_COLORS)[number];
export const LAYOUT_ALIGNMENTS = ["left", "center", "right"] as const;
export type LayoutAlignment = (typeof LAYOUT_ALIGNMENTS)[number];
export const PAGE_MARGINS = ["narrow", "normal", "wide"] as const;
export type PageMargin = (typeof PAGE_MARGINS)[number];
export const ACTION_ITEM_LAYOUTS = ["table", "list"] as const;
export type ActionItemLayout = (typeof ACTION_ITEM_LAYOUTS)[number];

export const LAYOUT_TITLE_MAX = 200;
export const LAYOUT_FOOTER_MAX = 300;
export const LAYOUT_HEADING_MAX = 120;
/** The longest layout JSON a save sends; a full layout is a small fraction of it. */
export const LAYOUT_JSON_MAX = 16_000;

export const LAYOUT_TOKENS = ["meetingTitle", "meetingDate", "projectName"] as const;
export type LayoutToken = (typeof LAYOUT_TOKENS)[number];
export type TokenValues = Record<LayoutToken, string>;

const shown = z.boolean().optional();

export const layoutFieldsSchema = z.strictObject({
  startDate: shown,
  time: shown,
  location: shown,
  chairedBy: shown,
  nextMeeting: shown,
  present: shown,
  apologies: shown,
  objective: shown,
  description: shown,
  dateReceived: shown,
  personResponsible: shown,
  dueDate: shown,
  status: shown,
  followUps: shown,
});

export const layoutSectionSchema = z.strictObject({
  key: z.enum(LAYOUT_SECTION_KEYS),
  visible: z.boolean(),
  heading: z.string().max(LAYOUT_HEADING_MAX).nullable(),
});
export type LayoutSection = z.infer<typeof layoutSectionSchema>;

/**
 * How the printed minutes look. Every key is optional, so a layout saved before there was a look
 * still reads; each one is a choice from a closed list, never CSS or a colour value.
 */
export const layoutStyleSchema = z.strictObject({
  typeface: z.enum(LAYOUT_TYPEFACES).optional(),
  textSize: z.enum(LAYOUT_TEXT_SIZES).optional(),
  lineSpacing: z.enum(LAYOUT_LINE_SPACINGS).optional(),
  headingColor: z.enum(LAYOUT_HEADING_COLORS).optional(),
  headerAlign: z.enum(LAYOUT_ALIGNMENTS).optional(),
  margins: z.enum(PAGE_MARGINS).optional(),
  numberedHeadings: z.boolean().optional(),
  sectionDividers: z.boolean().optional(),
  actionItems: z.enum(ACTION_ITEM_LAYOUTS).optional(),
});
export type LayoutStyle = z.infer<typeof layoutStyleSchema>;
export type ResolvedStyle = { [K in keyof LayoutStyle]-?: Exclude<LayoutStyle[K], undefined> };

export const minutesLayoutSchema = z.strictObject({
  version: z.literal(1),
  page: z.strictObject({
    size: z.enum(PAGE_SIZES),
    orientation: z.enum(PAGE_ORIENTATIONS),
  }),
  header: z.strictObject({
    showLogo: z.boolean(),
    title: z.string().max(LAYOUT_TITLE_MAX),
    showMeta: z.boolean(),
  }),
  footer: z.strictObject({
    text: z.string().max(LAYOUT_FOOTER_MAX),
    showPageNumbers: z.boolean(),
  }),
  sections: z
    .array(layoutSectionSchema)
    .max(LAYOUT_SECTION_KEYS.length)
    .refine((sections) => new Set(sections.map((s) => s.key)).size === sections.length, {
      message: "Each section appears once.",
    }),
  fields: layoutFieldsSchema,
  style: layoutStyleSchema.optional(),
});
export type MinutesLayout = z.infer<typeof minutesLayoutSchema>;

/** The look of a layout that chose none: how the minutes printed before there was a choice. */
export const DEFAULT_STYLE: ResolvedStyle = {
  typeface: "sans",
  textSize: "normal",
  lineSpacing: "normal",
  headingColor: "ink",
  headerAlign: "left",
  margins: "normal",
  numberedHeadings: false,
  sectionDividers: false,
  actionItems: "table",
};

const STYLE_KEYS = Object.keys(DEFAULT_STYLE) as Array<keyof ResolvedStyle>;

/** Every choice of the layout's look, the default standing in for one it does not make. */
export function styleOf(layout: MinutesLayout): ResolvedStyle {
  const chosen: LayoutStyle = layout.style ?? {};
  return Object.fromEntries(
    STYLE_KEYS.map((key) => [key, chosen[key] ?? DEFAULT_STYLE[key]]),
  ) as ResolvedStyle;
}

export function setStyle(layout: MinutesLayout, patch: LayoutStyle): MinutesLayout {
  return { ...layout, style: { ...layout.style, ...patch } };
}

export function withOrientation(
  layout: MinutesLayout,
  orientation: PageOrientation,
): MinutesLayout {
  return layout.page.orientation === orientation
    ? layout
    : { ...layout, page: { ...layout.page, orientation } };
}

/**
 * The layout every meeting printed in before layouts existed: the same sections in the same
 * order, every field shown, A4 portrait, no footer and no page numbers.
 */
export const BUILT_IN_LAYOUT: MinutesLayout = {
  version: 1,
  page: { size: "A4", orientation: "portrait" },
  header: { showLogo: false, title: "{meetingTitle}", showMeta: true },
  footer: { text: "", showPageNumbers: false },
  sections: LAYOUT_SECTION_KEYS.map((key) => ({ key, visible: true, heading: null })),
  fields: {},
};

/** Every section once: a section a layout does not list yet is added, shown, where it belongs. */
export function withAllSections(layout: MinutesLayout): MinutesLayout {
  const listed = new Set(layout.sections.map((section) => section.key));
  const missing = LAYOUT_SECTION_KEYS.filter((key) => !listed.has(key));
  if (missing.length === 0) return layout;
  const sections = [...layout.sections];
  for (const key of missing) {
    const at = LAYOUT_SECTION_KEYS.indexOf(key);
    const before = sections.findIndex((s) => LAYOUT_SECTION_KEYS.indexOf(s.key) > at);
    const entry = { key, visible: true, heading: null };
    if (before === -1) sections.push(entry);
    else sections.splice(before, 0, entry);
  }
  return { ...layout, sections };
}

/** A stored layout, or null when it is missing, not JSON, or not a version 1 layout. */
export function parseLayoutJson(json: string | null | undefined): MinutesLayout | null {
  if (!json) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = minutesLayoutSchema.safeParse(raw);
  return parsed.success ? withAllSections(parsed.data) : null;
}

/** The layout as it is stored: validated again, so nothing the schema refuses is ever written. */
export function layoutJson(layout: MinutesLayout): string {
  return JSON.stringify(minutesLayoutSchema.parse(layout));
}

export const isFieldShown = (layout: MinutesLayout, field: LayoutFieldKey): boolean =>
  layout.fields[field] !== false;

/** The three tokens replaced by their values; any other brace text is left as it was typed. */
export function fillTokens(text: string, values: TokenValues): string {
  return text.replace(/\{(meetingTitle|meetingDate|projectName)\}/g, (_match, name: string) =>
    name in values ? values[name as LayoutToken] : _match,
  );
}

export interface LayoutTemplateRow {
  MinutesPrintTemplateId: number;
  OwnerUserId: number;
  ProjectId: number | null;
  IsDefault: boolean;
  LayoutJson: string;
}

export type LayoutSource =
  { kind: "meeting" } | { kind: "template"; templateId: number } | { kind: "built-in" };

/**
 * The layout a meeting prints in: its own arrangement, else the default template (the project's
 * shared default before the reader's personal one), else the built-in layout. A stored layout
 * that no longer reads is passed over, never half-used.
 */
export function resolveLayout({
  meetingLayoutJson,
  templates,
  projectId,
  userId,
}: {
  meetingLayoutJson: string | null;
  templates: readonly LayoutTemplateRow[];
  projectId: number;
  userId: number;
}): { layout: MinutesLayout; source: LayoutSource } {
  const own = parseLayoutJson(meetingLayoutJson);
  if (own) return { layout: own, source: { kind: "meeting" } };
  const defaults = [
    ...templates.filter((t) => t.IsDefault && t.ProjectId === projectId),
    ...templates.filter((t) => t.IsDefault && t.ProjectId === null && t.OwnerUserId === userId),
  ];
  for (const template of defaults) {
    const layout = parseLayoutJson(template.LayoutJson);
    if (layout) {
      return { layout, source: { kind: "template", templateId: template.MinutesPrintTemplateId } };
    }
  }
  return { layout: BUILT_IN_LAYOUT, source: { kind: "built-in" } };
}

/** The templates a meeting of this project can use: the reader's own and this project's shared ones. */
export function templatesFor<T extends LayoutTemplateRow>(
  templates: readonly T[],
  projectId: number,
  userId: number,
): T[] {
  return templates.filter((t) =>
    t.ProjectId === null ? t.OwnerUserId === userId : t.ProjectId === projectId,
  );
}

export function moveSection(
  layout: MinutesLayout,
  key: LayoutSectionKey,
  step: -1 | 1,
): MinutesLayout | null {
  const from = layout.sections.findIndex((s) => s.key === key);
  const to = from + step;
  if (from === -1 || to < 0 || to >= layout.sections.length) return null;
  return placeSection(layout, key, to);
}

/** The section taken out and put back at `index` of the list as it stands without it. */
export function placeSection(
  layout: MinutesLayout,
  key: LayoutSectionKey,
  index: number,
): MinutesLayout {
  const section = layout.sections.find((s) => s.key === key);
  if (!section) return layout;
  const rest = layout.sections.filter((s) => s.key !== key);
  const at = Math.max(0, Math.min(index, rest.length));
  return { ...layout, sections: [...rest.slice(0, at), section, ...rest.slice(at)] };
}

export function setSection(
  layout: MinutesLayout,
  key: LayoutSectionKey,
  patch: Partial<Omit<LayoutSection, "key">>,
): MinutesLayout {
  return {
    ...layout,
    sections: layout.sections.map((s) => (s.key === key ? { ...s, ...patch } : s)),
  };
}

export function setField(
  layout: MinutesLayout,
  field: LayoutFieldKey,
  visible: boolean,
): MinutesLayout {
  return { ...layout, fields: { ...layout.fields, [field]: visible } };
}

const MARGIN_PAGE_SUFFIX: Record<PageMargin, string> = {
  narrow: "Narrow",
  normal: "",
  wide: "Wide",
};

/**
 * The named @page rule (globals.css) for the paper, turn, page numbers and margins a layout asks
 * for. The page name is the only thing a layout sets on the page's style, and it is always one of
 * PRINT_PAGE_NAMES.
 */
export function printPageName(layout: MinutesLayout): string {
  const size = layout.page.size === "Letter" ? "Letter" : "";
  const turn = layout.page.orientation === "landscape" ? "Landscape" : "";
  const numbers = layout.footer.showPageNumbers ? "Numbered" : "";
  const margins = MARGIN_PAGE_SUFFIX[styleOf(layout).margins] ?? "";
  return `minutes${size}${turn}${numbers}${margins}`;
}

export const PRINT_PAGE_NAMES: readonly string[] = PAGE_SIZES.flatMap((size) =>
  PAGE_ORIENTATIONS.flatMap((orientation) =>
    [false, true].flatMap((showPageNumbers) =>
      PAGE_MARGINS.map((margins) =>
        printPageName({
          ...BUILT_IN_LAYOUT,
          page: { size, orientation },
          footer: { text: "", showPageNumbers },
          style: { margins },
        }),
      ),
    ),
  ),
);

/** What a template prints on and in, for the template picker. */
export function layoutSummary(layout: MinutesLayout): {
  size: PageSize;
  orientation: PageOrientation;
  typeface: LayoutTypeface;
} {
  return {
    size: layout.page.size,
    orientation: layout.page.orientation,
    typeface: styleOf(layout).typeface,
  };
}
