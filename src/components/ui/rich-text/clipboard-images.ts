import { isAllowedImageSrc } from "@/lib/rich-text/images";

const IMAGE_TAG = /<img\b[^<>]*>/gi;
const SRC_ATTRIBUTE = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const TABLE_TAG = /<table\b/i;
const HIDDEN_ELEMENTS = ["head", "style", "script", "xml"];

/**
 * The text of clipboard markup with comments, head, style, script, xml elements and tags removed.
 * Clipboard HTML comes from any page, so this is one pass: a closer that is missing once is
 * missing for every later opener, which keeps a long run of unclosed openers from rescanning the
 * rest of the text each time.
 */
function visibleText(html: string): string {
  const lower = html.toLowerCase();
  const missing = new Set<string>();
  let text = "";
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open === -1) {
      text += html.slice(at);
      break;
    }
    text += html.slice(at, open);
    if (lower.startsWith("<!--", open) && !missing.has("-->")) {
      const end = lower.indexOf("-->", open + 4);
      if (end !== -1) {
        at = end + 3;
        continue;
      }
      missing.add("-->");
    }
    const hidden = HIDDEN_ELEMENTS.find(
      (name) =>
        lower.startsWith(name, open + 1) && !/\w/.test(lower.charAt(open + 1 + name.length)),
    );
    if (hidden && !missing.has(hidden)) {
      const end = lower.indexOf(`</${hidden}>`, open + 1);
      if (end !== -1) {
        at = end + hidden.length + 3;
        continue;
      }
      missing.add(hidden);
    }
    const close = html.indexOf(">", open + 1);
    if (close === -1) {
      text += html.slice(open);
      break;
    }
    at = close + 1;
  }
  return text.replace(/&nbsp;|&#160;|&#xa0;/gi, "").trim();
}

export function countImages(html: string): number {
  return html.match(IMAGE_TAG)?.length ?? 0;
}

export function prefersClipboardHtml(html: string): boolean {
  return TABLE_TAG.test(html) || visibleText(html) !== "";
}

/** The sanitiser keeps only pictures the app already stores, so any other src is dropped. */
export function dropsImages(html: string): boolean {
  return (html.match(IMAGE_TAG) ?? []).some((tag) => {
    const match = SRC_ATTRIBUTE.exec(tag);
    return !isAllowedImageSrc(match?.[1] ?? match?.[2] ?? match?.[3]);
  });
}
