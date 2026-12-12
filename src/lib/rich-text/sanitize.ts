import sanitizeHtml from "sanitize-html";
import {
  DRAWING_ATTRIBUTE,
  DRAWING_HEIGHT_ATTRIBUTE,
  DRAWING_WIDTH_ATTRIBUTE,
  drawingSide,
  drawingSvg,
  drawingWords,
  parseDrawing,
  svgMarkup,
} from "@/lib/markup/drawing";
import { messages } from "@/lib/messages";
import {
  CELL_SHADES,
  CHECKED_VALUES,
  CHECKLIST_TYPE,
  HIGHLIGHT_COLORS,
  PAGE_BREAK_VALUE,
  TEXT_COLORS,
  indentLevel,
  listStart,
  nearestColor,
  numberingCss,
} from "./formats";
import { imagePixels, isAllowedImageSrc } from "./images";
import { isAllowedLinkHref, isAllowedLocalPath, LOCAL_PATH_LINK_ATTRIBUTES } from "./links";
import { MENTION_ATTRIBUTE, isMentionId } from "./mentions";
import { installRichTextSanitizer } from "./schema";
import { stripRepeatedly } from "./strip-tags";

/**
 * Server-side rich-text sanitiser (ADR-0025, ADR-0041). The allow-list is
 * exactly what the toolbar can produce, plus the legacy Access markup it
 * converts: <div> → <p>, <font face size color> → <span style data-color>,
 * b/i/strike/del → the editor's strong/em/s. Colours, shades, indents and
 * numbering are checked against the shared vocabulary (formats.ts). Server only: client modules never import this file
 * (src/tests/rich-text-boundaries.test.ts), so sanitize-html stays out of the
 * browser. Loading it installs the sanitiser for richTextSchema.
 */

const ALIGN = { "text-align": [/^(?:left|right|center|justify)$/] };

/** Word's HTML <font size=1..7> scale, in points. */
const LEGACY_FONT_SIZES_PT = [8, 10, 12, 14, 18, 24, 36] as const;

/** <font size> → points: 1–7, or +n/−n relative to the default size 3. */
export function legacyFontSizeToPt(size: string | undefined): string | null {
  const match = /^\s*([+-]?)(\d)\s*$/.exec(size ?? "");
  if (!match) return null;
  const value = Number(match[2]);
  const index = match[1] === "+" ? 3 + value : match[1] === "-" ? 3 - value : value;
  return `${LEGACY_FONT_SIZES_PT[Math.min(Math.max(index, 1), 7) - 1]}pt`;
}

// Font names: letters, digits, spaces, hyphens, quotes and commas; no ( ) ; : \ or url().
const FONT_FAMILY = /^[\w\s"',-]{1,200}$/;
// 1 to 200: the toolbar stops at 72pt, and a larger run only fills the screen with one glyph.
const FONT_SIZE = /^(?:(?:[1-9]\d?|1\d\d)(?:\.\d{1,4})?|200)(?:pt|px)$/;
const TEXT_DECORATION = /^(?:none|underline|line-through)(?:\s+(?:underline|line-through))?$/;
const CELL_SPAN = /^(?:[1-9]|[1-4]\d|50)$/;
const HEADINGS = ["h2", "h3", "h4", "h5", "h6"] as const;
const LIST_STYLE = /^(?:decimal|lower-alpha|upper-alpha|lower-roman|upper-roman)$/;

function cell(tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  const kept: sanitizeHtml.Attributes = {};
  for (const name of ["colspan", "rowspan"]) {
    const value = attribs[name]?.trim();
    if (value && CELL_SPAN.test(value) && value !== "1") kept[name] = value;
  }
  const shade = nearestColor(attribs["data-shade"], CELL_SHADES);
  if (shade) kept["data-shade"] = shade;
  return { tagName, attribs: kept };
}

/** The `color:` value of a style attribute (legacy and pasted markup). */
function styleColor(style: string | undefined): string | undefined {
  return style?.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i)?.[1];
}

/** p and h2–h6 keep their style (filtered to text-align below) and a valid indent level. */
function block(tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  const kept: sanitizeHtml.Attributes = {};
  if (attribs.style) kept.style = attribs.style;
  const indent = indentLevel(attribs["data-indent"]);
  if (indent > 0) kept["data-indent"] = String(indent);
  return { tagName, attribs: kept };
}

/** A span keeps its style (filtered below) and a colour name, mapped from a CSS colour if need be. */
function span(_tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  const kept: sanitizeHtml.Attributes = {};
  if (attribs.style) kept.style = attribs.style;
  const color =
    nearestColor(attribs["data-color"], TEXT_COLORS) ??
    nearestColor(styleColor(attribs.style), TEXT_COLORS);
  if (color) kept["data-color"] = color;
  // A mention keeps only the id it names; its text is text like any other.
  const mention = attribs[MENTION_ATTRIBUTE]?.trim();
  if (isMentionId(mention)) kept[MENTION_ATTRIBUTE] = mention;
  return { tagName: "span", attribs: kept };
}

function highlight(_tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  const color = nearestColor(attribs["data-color"], HIGHLIGHT_COLORS);
  return { tagName: "mark", attribs: color ? { "data-color": color } : {} };
}

/** <ol>: a numbering type other than 1 (with its list-style-type) and a start other than 1. */
function orderedList(_tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  const kept: sanitizeHtml.Attributes = {};
  const start = listStart(attribs.start);
  if (start !== null && start !== 1) kept.start = String(start);
  const type = attribs.type?.trim();
  const css = numberingCss(type);
  if (type && css && type !== "1") {
    kept.type = type;
    kept.style = `list-style-type:${css}`;
  }
  return { tagName: "ol", attribs: kept };
}

/** <ul>: a checklist only for data-type="checklist", otherwise a plain bullet list. */
function bulletList(_tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  return {
    tagName: "ul",
    attribs: attribs["data-type"] === CHECKLIST_TYPE ? { "data-type": CHECKLIST_TYPE } : {},
  };
}

/** <li>: ticked or not, and only inside a checklist, where the box is drawn from it. */
function listItem(_tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  const checked = attribs["data-checked"]?.trim();
  return {
    tagName: "li",
    attribs:
      checked && (CHECKED_VALUES as readonly string[]).includes(checked)
        ? { "data-checked": checked }
        : {},
  };
}

/** <hr>: a page break only for data-page-break="true", otherwise a line. */
function rule(_tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  return {
    tagName: "hr",
    attribs:
      attribs["data-page-break"] === PAGE_BREAK_VALUE
        ? { "data-page-break": PAGE_BREAK_VALUE }
        : {},
  };
}

/** <font face size color> → <span style data-color> with the equivalent font and colour name. */
function legacyFont(_tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  const styles: string[] = [];
  const face = attribs.face?.trim();
  if (face && FONT_FAMILY.test(face)) styles.push(`font-family:${face}`);
  const size = legacyFontSizeToPt(attribs.size);
  if (size) styles.push(`font-size:${size}`);
  const kept: sanitizeHtml.Attributes = styles.length ? { style: styles.join(";") } : {};
  const color = nearestColor(attribs.color, TEXT_COLORS);
  if (color) kept["data-color"] = color;
  return { tagName: "span", attribs: kept };
}

/**
 * A picture keeps the size the editor gave it (ADR-0078), as width and height attributes in whole
 * pixels. A size that is not that — a percentage, a unit, a CSS declaration — is dropped, and a
 * height without a width goes with it, so the stored size is always one the browser can scale from
 * the page's own width. Style never reaches a picture: the allow-list below carries no img style.
 */
function picture(_tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  const kept = { ...attribs };
  const width = imagePixels(attribs.width);
  const height = width === null ? null : imagePixels(attribs.height);
  if (width === null) delete kept.width;
  else kept.width = width;
  if (height === null) delete kept.height;
  else kept.height = height;
  return { tagName: "img", attribs: kept };
}

/**
 * A drawing (ADR-0088) keeps its marks, checked one by one and written again, and its size in
 * whole pixels; anything else in it (its SVG included) goes, and is drawn again from the marks
 * after the pass (`withDrawings`). Any other <div> is a paragraph, as before.
 */
function division(tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  if (attribs[DRAWING_ATTRIBUTE] === undefined) return block("p", attribs);
  const shapes = parseDrawing(attribs[DRAWING_ATTRIBUTE]);
  const width = drawingSide(attribs[DRAWING_WIDTH_ATTRIBUTE], "width");
  const height = drawingSide(attribs[DRAWING_HEIGHT_ATTRIBUTE], "height");
  if (!shapes || width === null || height === null) return { tagName: "p", attribs: {} };
  return {
    tagName,
    attribs: {
      [DRAWING_ATTRIBUTE]: JSON.stringify(shapes),
      [DRAWING_WIDTH_ATTRIBUTE]: String(width),
      [DRAWING_HEIGHT_ATTRIBUTE]: String(height),
    },
  };
}

const DRAWING_OPEN = new RegExp(
  `<div ${DRAWING_ATTRIBUTE}="([^"]*)" ${DRAWING_WIDTH_ATTRIBUTE}="(\\d+)" ${DRAWING_HEIGHT_ATTRIBUTE}="(\\d+)">`,
  "g",
);

function decodeAttribute(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * Each drawing's picture, drawn from its checked marks into the sanitised HTML, in place of
 * whatever it held: the SVG every reader of the text sees is only ever this function's.
 */
function withDrawings(html: string): string {
  if (!html.includes(DRAWING_ATTRIBUTE)) return html;
  let result = "";
  let at = 0;
  DRAWING_OPEN.lastIndex = 0;
  for (let open = DRAWING_OPEN.exec(html); open; open = DRAWING_OPEN.exec(html)) {
    if (open.index < at) continue;
    // Its end: the </div> that closes it (only drawings are <div> once sanitised).
    const tags = /<(\/?)div\b[^>]*>/g;
    tags.lastIndex = open.index + open[0].length;
    let depth = 1;
    let end = html.length;
    for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
      depth += tag[1] ? -1 : 1;
      if (depth === 0) {
        end = tag.index + tag[0].length;
        break;
      }
    }
    const shapes = parseDrawing(decodeAttribute(open[1]!)) ?? [];
    const size = { width: Number(open[2]), height: Number(open[3]) };
    const words = drawingWords(shapes);
    const svg = svgMarkup(drawingSvg(shapes, size, messages.markup.drawing.label(words)));
    result += `${html.slice(at, open.index)}${open[0]}${svg}</div>`;
    at = end;
    DRAWING_OPEN.lastIndex = end;
  }
  return result + html.slice(at);
}

const LINK_CONTROL = /[\u0000-\u0020\u007f-\u009f]/;

function isCleanLinkHref(href: string): boolean {
  if (!href || LINK_CONTROL.test(href) || !isAllowedLinkHref(href)) return false;
  if (/^mailto:/i.test(href)) {
    const addr = href.slice("mailto:".length).trim();
    return addr.length > 0 && !/\s/.test(addr);
  }
  try {
    const parsed = new URL(href);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname.length > 0 &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

/** Only http/https/mailto links survive, always with rel; anything else keeps its text. */
function link(_tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  const href = attribs.href?.trim() ?? "";
  if (isCleanLinkHref(href)) return { tagName: "a", attribs: { href, rel: "noopener noreferrer" } };
  // A local folder link (ADR-0075) keeps data-local-path and never an href.
  const path = attribs["data-local-path"]?.trim() ?? "";
  if (!href && isAllowedLocalPath(path))
    return { tagName: "a", attribs: { "data-local-path": path, ...LOCAL_PATH_LINK_ATTRIBUTES } };
  return { tagName: "span", attribs: {} };
}

const CONTROL_CHARACTERS = new RegExp("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]", "g");

const OPTIONS: sanitizeHtml.IOptions = {
  // Text only: a control character inside an attribute is refused by that attribute's own rule.
  textFilter: (text) => text.replace(CONTROL_CHARACTERS, ""),
  allowedTags: [
    "p",
    "br",
    "strong",
    "em",
    "u",
    "s",
    "ul",
    "ol",
    "li",
    ...HEADINGS,
    "blockquote",
    // Inline code carries no attributes and no behaviour of its own (ADR-0084 §2.6).
    "code",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "a",
    "img",
    "span",
    "mark",
    "hr",
    // Only a drawing (ADR-0088): any other <div> becomes a paragraph.
    "div",
  ],
  // The transforms below check every value; these lists only name what may stay.
  allowedAttributes: {
    a: ["href", "rel", "data-local-path", ...Object.keys(LOCAL_PATH_LINK_ATTRIBUTES)],
    img: ["src", "alt", "width", "height"],
    td: ["colspan", "rowspan", "data-shade"],
    th: ["colspan", "rowspan", "data-shade"],
    span: ["style", "data-color", MENTION_ATTRIBUTE],
    mark: ["data-color"],
    ol: ["start", "type", "style"],
    ul: ["data-type"],
    li: ["data-checked"],
    hr: ["data-page-break"],
    div: [DRAWING_ATTRIBUTE, DRAWING_WIDTH_ATTRIBUTE, DRAWING_HEIGHT_ATTRIBUTE],
    p: ["style", "data-indent"],
    ...Object.fromEntries(HEADINGS.map((h) => [h, ["style", "data-indent"]])),
  },
  allowedStyles: {
    span: {
      "font-family": [FONT_FAMILY],
      "font-size": [FONT_SIZE],
      "text-decoration": [TEXT_DECORATION],
    },
    ol: { "list-style-type": [LIST_STYLE] },
    p: ALIGN,
    ...Object.fromEntries(HEADINGS.map((h) => [h, ALIGN])),
  },
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesByTag: {},
  allowedSchemesAppliedToAttributes: ["href"],
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  exclusiveFilter: (frame) => frame.tag === "img" && !isAllowedImageSrc(frame.attribs.src),
  // Their text is dropped with the tag (the rest keep their text).
  nonTextTags: [
    "script",
    "style",
    "textarea",
    "option",
    "noscript",
    "iframe",
    "object",
    "embed",
    "template",
    "title",
    "svg",
    "math",
  ],
  transformTags: {
    div: division,
    p: block,
    h1: (_tagName, attribs) => block("h2", attribs),
    ...Object.fromEntries(HEADINGS.map((h) => [h, block])),
    b: "strong",
    i: "em",
    strike: "s",
    del: "s",
    td: cell,
    th: cell,
    span,
    img: picture,
    mark: highlight,
    ol: orderedList,
    ul: bulletList,
    li: listItem,
    hr: rule,
    font: legacyFont,
    a: link,
  },
};

const MAX_PASSES = 4;

/**
 * Sanitises rich-text HTML to the ADR-0025 allow-list. The result is a fixed point: markup the
 * parser repairs (a div holding a table) is run again until a pass changes nothing, so rendering
 * and saving never keep adding to it.
 */
export function sanitizeRichText(html: string): string {
  let current = html;
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const next = sanitizeHtml(current, OPTIONS).trim();
    if (next === current) break;
    current = next;
  }
  return withDrawings(current);
}

/**
 * Plain text for list cards, search snippets and CSV export: block ends and
 * <br> become line breaks, table cells are tab-separated, entities decoded.
 */
export function htmlToPlainText(html: string): string {
  const blocks = sanitizeRichText(html)
    // A list item's or cell's last paragraph ends with its container, not a line.
    .replace(/<\/p>(?=<\/(?:li|td|th)>)/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<hr[^>]*>/gi, "\n")
    // A drawing's words (its shapes' and labels'), apart.
    .replace(/<\/text>/gi, " ")
    .replace(/<\/div>/gi, "\n")
    .replace(/<\/(?:p|h[2-6]|li|tr|blockquote)>/gi, "\n")
    .replace(/<\/(?:td|th)>/gi, "\t");
  return (
    stripRepeatedly(blocks, /<[^>]*>/g)
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&")
      .split("\n")
      // The lookbehind starts a match only at the start of a run, which keeps a long run of
      // spaces before a letter linear (without it, 40k spaces took 3.7 s).
      .map((line) => line.replace(/(?<![ \t])[ \t]+$/, ""))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

installRichTextSanitizer(sanitizeRichText);
