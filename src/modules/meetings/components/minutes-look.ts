import {
  styleOf,
  type ActionItemLayout,
  type LayoutAlignment,
  type LayoutHeadingColor,
  type LayoutLineSpacing,
  type LayoutTextSize,
  type LayoutTypeface,
  type MinutesLayout,
  type PageMargin,
  type PageOrientation,
  type PageSize,
} from "../schemas/print-layout";

/**
 * The printed minutes' look as class names, each picked from a fixed map by a choice the layout
 * schema allows. Nothing a layout carries is ever written into a class or a style itself.
 */

const TYPEFACE: Record<LayoutTypeface, string> = {
  sans: "font-sans",
  serif: "font-serif",
  mono: "font-mono",
};

interface TypeScale {
  body: string;
  heading: string;
  title: string;
  small: string;
}

const TEXT_SIZE: Record<LayoutTextSize, TypeScale> = {
  small: { body: "text-xs", heading: "text-sm", title: "text-xl", small: "text-[10px]" },
  normal: { body: "text-sm", heading: "text-base", title: "text-2xl", small: "text-xs" },
  large: { body: "text-base", heading: "text-lg", title: "text-3xl", small: "text-sm" },
};

const LINE_SPACING: Record<LayoutLineSpacing, string> = {
  tight: "leading-snug",
  normal: "leading-normal",
  relaxed: "leading-relaxed",
};

const HEADING_COLOR: Record<LayoutHeadingColor, string> = {
  ink: "text-ink",
  accent: "text-accent",
  blue: "text-tone-blue-ink",
  green: "text-tone-green-ink",
  purple: "text-tone-purple-ink",
  red: "text-tone-red-ink",
};

const HEADER_ALIGN: Record<LayoutAlignment, { row: string; text: string }> = {
  left: { row: "flex items-start justify-between gap-4", text: "flex flex-col gap-1" },
  center: {
    row: "flex flex-col-reverse items-center gap-3 text-center",
    text: "flex flex-col items-center gap-1",
  },
  right: {
    row: "flex flex-row-reverse items-start justify-between gap-4 text-right",
    text: "flex flex-col items-end gap-1",
  },
};

/** The section numbers and the lines between sections come from globals.css. */
const NUMBERED = "minutes-numbered";
const SECTION = "flex flex-col gap-6";
const DIVIDED = "flex flex-col gap-6 border-t border-line pt-6";

export interface MinutesLook {
  /** The document: typeface, body text size and line spacing, inherited by everything in it. */
  root: string;
  title: string;
  heading: string;
  small: string;
  headerRow: string;
  headerText: string;
  /** A section, and every section after the first when dividers are on. */
  section: string;
  sectionAfterFirst: string;
  actionItems: ActionItemLayout;
}

export function minutesLook(layout: MinutesLayout): MinutesLook {
  const style = styleOf(layout);
  const scale = TEXT_SIZE[style.textSize];
  const color = HEADING_COLOR[style.headingColor];
  const align = HEADER_ALIGN[style.headerAlign];
  return {
    root: [
      TYPEFACE[style.typeface],
      scale.body,
      LINE_SPACING[style.lineSpacing],
      style.numberedHeadings ? NUMBERED : "",
    ]
      .filter(Boolean)
      .join(" "),
    title: `${scale.title} ${color}`,
    heading: `${scale.heading} ${color}`,
    small: scale.small,
    headerRow: align.row,
    headerText: align.text,
    section: SECTION,
    sectionAfterFirst: style.sectionDividers ? DIVIDED : SECTION,
    actionItems: style.actionItems,
  };
}

/** The paper's width on screen, so the page wraps where the printed one will. */
const PAPER_WIDTH: Record<PageSize, Record<PageOrientation, string>> = {
  A4: { portrait: "w-[210mm]", landscape: "w-[297mm]" },
  Letter: { portrait: "w-[216mm]", landscape: "w-[279mm]" },
};

/** The paper's margins on screen; the printer takes the same ones from the named @page rule. */
const PAPER_MARGIN: Record<PageMargin, Record<PageOrientation, string>> = {
  narrow: { portrait: "px-[8mm] py-[8mm]", landscape: "px-[8mm] py-[8mm]" },
  normal: { portrait: "px-[12mm] py-[15mm]", landscape: "px-[15mm] py-[12mm]" },
  wide: { portrait: "px-[22mm] py-[25mm]", landscape: "px-[25mm] py-[22mm]" },
};

/** Screen only: on paper the sheet is the page itself, sized and margined by its @page rule. */
const PAPER_PRINT = "print:w-auto print:max-w-none print:border-0 print:p-0 print:shadow-none";

export function paperClasses(layout: MinutesLayout): string {
  const { size, orientation } = layout.page;
  return [
    "mx-auto max-w-full shrink-0 rounded-md border border-line bg-surface text-ink shadow-sm",
    PAPER_WIDTH[size][orientation],
    PAPER_MARGIN[styleOf(layout).margins][orientation],
    PAPER_PRINT,
  ].join(" ");
}

/** Every class a look can give, so a guardrail can prove none comes from anywhere else. */
export const LOOK_CLASS_MAPS = {
  TYPEFACE,
  TEXT_SIZE,
  LINE_SPACING,
  HEADING_COLOR,
  HEADER_ALIGN,
  PAPER_WIDTH,
  PAPER_MARGIN,
} as const;
