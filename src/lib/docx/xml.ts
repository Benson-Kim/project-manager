/**
 * XML helpers for the Word writer. Every string that reaches a document part goes through
 * `escapeXml`, which first drops the characters XML 1.0 has no way to carry and then escapes the
 * five that would otherwise end an element early. A report's content is whatever an author typed,
 * so this is the boundary that keeps a stray `<` from producing a file Word refuses to open.
 */

/** Characters XML 1.0 cannot represent at all; they are dropped rather than escaped. */
const ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

/** Strip the characters XML 1.0 forbids, leaving tab, newline and carriage return. */
export function stripIllegalXmlChars(value: string): string {
  return value.replace(ILLEGAL, "");
}

/** Make a string safe to place inside an element or an attribute. */
export function escapeXml(value: string): string {
  return stripIllegalXmlChars(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** The declaration every part of the package opens with. */
export const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

/** A part's bytes, declaration included. */
export function xmlPart(body: string): Buffer {
  return Buffer.from(XML_DECLARATION + body, "utf8");
}
