import { constants as fsConstants } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { extensionOf } from "@/lib/file-names";
import { openNoFollow } from "./store";

/**
 * What an upload really is (ADR-0026 §4, STANDARDS §4): decided from its bytes,
 * never from its name or the browser's MIME type. The extension must then agree
 * with the bytes. Server only.
 */

export type SniffResult =
  { ok: true; contentType: string } | { ok: false; reason: "empty" | "type" };

/** Random access to the upload: the stored temp file, or a Buffer in tests. */
export interface ByteSource {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

const OFFICE = {
  ".docx": {
    folder: "word/",
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  ".xlsx": {
    folder: "xl/",
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  ".pptx": {
    folder: "ppt/",
    contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  },
} as const;

const TEXT = {
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".eml": "message/rfc822",
} as const;

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
const GIF87 = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]; // GIF87a
const GIF89 = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]; // GIF89a
const RIFF = [0x52, 0x49, 0x46, 0x46]; // RIFF
const WEBP = [0x57, 0x45, 0x42, 0x50]; // WEBP, after the RIFF size
const ZIP = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04
const CFB = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // OLE compound file (.msg)

/** Room for a long scrolling screenshot and a 64-megapixel photo. */
export const MAX_IMAGE_SIDE = 32_767;
export const MAX_IMAGE_PIXELS = 65_000_000;

const startsWith = (bytes: Uint8Array, magic: readonly number[]) =>
  bytes.length >= magic.length && magic.every((b, i) => bytes[i] === b);

const REFUSED: SniffResult = { ok: false, reason: "type" };

const validDimensions = (width: number, height: number): boolean =>
  width >= 1 &&
  height >= 1 &&
  width <= MAX_IMAGE_SIDE &&
  height <= MAX_IMAGE_SIDE &&
  width * height <= MAX_IMAGE_PIXELS;

/** Sniff `source`, whose display name is `fileName`. */
export async function sniff(source: ByteSource, fileName: string): Promise<SniffResult> {
  if (source.size === 0) return { ok: false, reason: "empty" };
  const ext = extensionOf(fileName);
  const head = await source.read(0, Math.min(source.size, 32));

  if (startsWith(head, PDF)) {
    return ext === ".pdf" && (await isValidPdf(source, head)) ? accept("application/pdf") : REFUSED;
  }
  if (startsWith(head, PNG)) {
    return ext === ".png" && isValidPng(head) ? accept("image/png") : REFUSED;
  }
  if (startsWith(head, JPEG)) {
    return (ext === ".jpg" || ext === ".jpeg") && (await isValidJpeg(source))
      ? accept("image/jpeg")
      : REFUSED;
  }
  if (startsWith(head, GIF87) || startsWith(head, GIF89)) {
    return ext === ".gif" && isValidGif(head) ? accept("image/gif") : REFUSED;
  }
  if (head.length >= 12 && startsWith(head, RIFF) && startsWith(head.subarray(8), WEBP)) {
    return ext === ".webp" && isValidWebp(head, source.size) ? accept("image/webp") : REFUSED;
  }
  if (startsWith(head, ZIP)) {
    if (!(ext in OFFICE)) return REFUSED;
    const office = OFFICE[ext as keyof typeof OFFICE];
    return (await officeFolder(source)) === office.folder ? accept(office.contentType) : REFUSED;
  }
  if (startsWith(head, CFB)) {
    return ext === ".msg" && (await isOutlookMsgCfb(source))
      ? accept("application/vnd.ms-outlook")
      : REFUSED;
  }
  if (ext in TEXT) {
    const firstLine = await readUtf8Text(source);
    if (firstLine === null) return REFUSED;
    if (ext === ".eml" && !/^[!#$%&'*+\-.0-9A-Z^_`a-z|~]+:[ \t]/.test(firstLine)) return REFUSED;
    return accept(TEXT[ext as keyof typeof TEXT]);
  }
  return REFUSED;
}

/** Sniff a file on disk (the received upload's temp file). */
export async function sniffFile(filePath: string, fileName: string): Promise<SniffResult> {
  const { handle, size } = await openNoFollow(filePath, fsConstants.O_RDONLY);
  try {
    return await sniff(
      {
        size,
        async read(offset, length) {
          const buffer = Buffer.alloc(length);
          const { bytesRead } = await handle.read(buffer, 0, length, offset);
          return buffer.subarray(0, bytesRead);
        },
      },
      fileName,
    );
  } finally {
    await handle.close();
  }
}

function accept(contentType: string): SniffResult {
  return { ok: true, contentType };
}

const u16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8);
const u32 = (b: Uint8Array, at: number) =>
  (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
const u16be = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!;
const u32be = (b: Uint8Array, at: number) =>
  ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;

function isValidPng(head: Uint8Array): boolean {
  if (head.length < 24) return false;
  // First chunk must be 13-byte IHDR.
  if (u32be(head, 8) !== 13) return false;
  if (head[12] !== 0x49 || head[13] !== 0x48 || head[14] !== 0x44 || head[15] !== 0x52) {
    return false;
  }
  const width = u32be(head, 16);
  const height = u32be(head, 20);
  return validDimensions(width, height);
}

function isValidGif(head: Uint8Array): boolean {
  if (head.length < 10) return false;
  return validDimensions(u16(head, 6), u16(head, 8));
}

function isValidWebp(head: Uint8Array, totalSize: number): boolean {
  if (head.length < 30) return false;
  const riffSize = u32(head, 4);
  if (riffSize < 22 || riffSize + 8 > totalSize) return false;
  const tag = String.fromCharCode(head[12]!, head[13]!, head[14]!, head[15]!);
  if (tag === "VP8 ") {
    if (head[23] !== 0x9d || head[24] !== 0x01 || head[25] !== 0x2a) return false;
    const width = u16(head, 26) & 0x3fff;
    const height = u16(head, 28) & 0x3fff;
    return validDimensions(width, height);
  }
  if (tag === "VP8L") {
    if (head[20] !== 0x2f) return false;
    const bits = u32(head, 21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return validDimensions(width, height);
  }
  if (tag === "VP8X") {
    const width = 1 + (head[24]! | (head[25]! << 8) | (head[26]! << 16));
    const height = 1 + (head[27]! | (head[28]! << 8) | (head[29]! << 16));
    return validDimensions(width, height);
  }
  return false;
}

async function isValidJpeg(source: ByteSource): Promise<boolean> {
  const limit = Math.min(source.size, 1024 * 1024);
  const buf = await source.read(0, limit);
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return false;
  let pos = 2;
  while (pos + 1 < buf.length) {
    while (pos < buf.length && buf[pos] !== 0xff) pos++;
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) return false;
    const marker = buf[pos++]!;
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (marker === 0xd9 || marker === 0xda) return false;
    if (pos + 2 > buf.length) return false;
    const segLen = u16be(buf, pos);
    if (segLen < 2 || pos + segLen > buf.length) return false;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (segLen < 7) return false;
      const height = u16be(buf, pos + 3);
      const width = u16be(buf, pos + 5);
      return validDimensions(width, height);
    }
    pos += segLen;
  }
  return false;
}

const PDF_ACTIVE_PATTERN =
  /\/(?:JavaScript|JS|Launch|RichMedia|SubmitForm|ImportData)(?=[\0\s()<>[\]{}/%])/;
const PDF_STREAM_START = />>\s*stream\r?\n/;
const PDF_STREAM_END = "endstream";
/** Kept from one read to the next, so a word cut in two is still found. */
const PDF_CARRY = 64;

async function isValidPdf(source: ByteSource, head: Uint8Array): Promise<boolean> {
  const headText = new TextDecoder("latin1").decode(head);
  if (!/^%PDF-[12]\.\d/.test(headText)) return false;

  const tailLen = Math.min(source.size, 4096);
  const tail = await source.read(source.size - tailLen, tailLen);
  const tailText = new TextDecoder("latin1").decode(tail);
  if (!/%%EOF[\r\n\s]*$/.test(tailText)) return false;

  return !(await hasActivePdfContent(source));
}

/**
 * Looks outside the streams only: a stream is compressed data, where a short
 * word such as /JS turns up by chance in any PDF of a few megabytes.
 */
async function hasActivePdfContent(source: ByteSource): Promise<boolean> {
  const chunk = 64 * 1024;
  const latin1 = new TextDecoder("latin1");
  let text = "";
  let inStream = false;
  for (let offset = 0; offset < source.size; offset += chunk) {
    text += latin1.decode(await source.read(offset, Math.min(chunk, source.size - offset)));
    for (;;) {
      if (inStream) {
        const end = text.indexOf(PDF_STREAM_END);
        if (end < 0) break;
        text = text.slice(end + PDF_STREAM_END.length);
        inStream = false;
        continue;
      }
      const start = PDF_STREAM_START.exec(text);
      if (PDF_ACTIVE_PATTERN.test(start ? text.slice(0, start.index) : text)) return true;
      if (!start) break;
      text = text.slice(start.index + start[0].length);
      inStream = true;
    }
    text = text.slice(-PDF_CARRY);
  }
  return false;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_CENTRAL_DIRECTORY = 4 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 10_000;
const MAX_UNCOMPRESSED_BYTES = 150 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 100;
/** A workbook with thousands of links has a few megabytes of them. */
const MAX_XML_PART_BYTES = 4 * 1024 * 1024;
/** Bit 0 of a ZIP entry's flags. Bit 3 only says the sizes follow the data, as Google Docs writes. */
const ZIP_ENCRYPTED = 0x0001;

interface ZipPart {
  name: string;
  rawName: string;
  method: number;
  compSize: number;
  uncompSize: number;
  localOffset: number;
}

function checkInfoZipUnicodeExtra(
  extra: Uint8Array,
  rawNameBytes: Uint8Array,
  decodedName: string,
): boolean {
  let p = 0;
  while (p + 4 <= extra.length) {
    const tag = u16(extra, p);
    const size = u16(extra, p + 2);
    if (p + 4 + size > extra.length) return false;
    if (tag === 0x7075) {
      if (size < 5) return false;
      const version = extra[p + 4]!;
      const expectedCrc = u32(extra, p + 5);
      if (version !== 1 || expectedCrc !== crc32(rawNameBytes)) return false;
      try {
        const unicodeName = new TextDecoder("utf-8", { fatal: true }).decode(
          extra.subarray(p + 9, p + 4 + size),
        );
        if (unicodeName !== decodedName) return false;
      } catch {
        return false;
      }
    }
    p += 4 + size;
  }
  return p === extra.length;
}

async function readZipEntryText(
  source: ByteSource,
  part: ZipPart,
  cdOffset: number,
): Promise<string | null> {
  if (part.method !== 0 && part.method !== 8) return null;
  if (part.compSize > MAX_XML_PART_BYTES || part.uncompSize > MAX_XML_PART_BYTES) return null;
  if (part.localOffset + 30 > cdOffset) return null;
  const lh = await source.read(part.localOffset, 30);
  if (lh.length < 30 || u32(lh, 0) !== LOCAL_SIGNATURE) return null;
  if ((u16(lh, 6) & ZIP_ENCRYPTED) !== 0) return null;
  const lhMethod = u16(lh, 8);
  if (lhMethod !== part.method) return null;
  const nameLen = u16(lh, 26);
  const extraLen = u16(lh, 28);
  const dataOffset = part.localOffset + 30 + nameLen + extraLen;
  if (dataOffset + part.compSize > cdOffset) return null;

  const lhNameBytes = await source.read(part.localOffset + 30, nameLen);
  if (lhNameBytes.length !== nameLen) return null;
  let lhName: string;
  try {
    lhName = new TextDecoder("utf-8", { fatal: true }).decode(lhNameBytes);
  } catch {
    return null;
  }
  if (lhName !== part.rawName) return null;

  const raw = await source.read(dataOffset, part.compSize);
  if (raw.length !== part.compSize) return null;

  let plain: Buffer;
  try {
    plain =
      part.method === 0
        ? Buffer.from(raw)
        : inflateRawSync(raw, { maxOutputLength: MAX_XML_PART_BYTES });
  } catch {
    return null;
  }
  if (plain.length !== part.uncompSize || plain.length > MAX_XML_PART_BYTES) return null;

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(plain);
  } catch {
    return null;
  }
}

const NAMED_XML_ENTITIES: Record<string, string> = {
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  amp: "&",
};

function decodeXmlEntities(xml: string): string {
  return xml.replace(
    /&(?:#x([0-9a-f]+)|#(\d+)|(quot|apos|lt|gt|amp));/gi,
    (_, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (named) return NAMED_XML_ENTITIES[named.toLowerCase()] ?? "";
      const cp = hex ? Number.parseInt(hex, 16) : Number.parseInt(dec ?? "", 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)
        ? String.fromCodePoint(cp)
        : "";
    },
  );
}

const OOXML_RELATIONSHIP =
  /^http:\/\/(?:schemas\.openxmlformats\.org\/officedocument\/2006|purl\.oclc\.org\/ooxml\/officedocument|schemas\.microsoft\.com\/office\/\d{4}(?:\/\d{2})?)\/relationships\/([a-z]+)(?:\/[a-z]+)?$/i;

/** Followed only when the reader asks, so these may lead anywhere but to a script or a Windows tool. */
const FOLLOWED_ON_REQUEST = new Set(["hyperlink", "externallinkpath", "xlexternallinkpath"]);
const RUNS_SOMETHING = /^(?:javascript|vbscript|data|search|ms-[a-z-]+|search-ms):/i;

/** Office shows these from the web as the file opens. */
const SHOWN_FROM_WEB = new Set(["image", "video", "audio", "media"]);

/** A drive path or a relative one: never the web, and never another PC, which would be sent a sign-in. */
function isOnThisPc(target: string): boolean {
  const place = target.replace(/^file:\/{0,3}(?=[a-z]:)/i, "");
  return /^[a-z]:[\\/]/i.test(place) || !/^(?:[\\/]{2}|[a-z][a-z0-9+.-]*:)/i.test(place);
}

function isSafeExternalTarget(type: string, target: string): boolean {
  const kind = OOXML_RELATIONSHIP.exec(type)?.[1]?.toLowerCase();
  if (!kind) return false;
  if (FOLLOWED_ON_REQUEST.has(kind)) return !RUNS_SOMETHING.test(target);
  return isOnThisPc(target) || (SHOWN_FROM_WEB.has(kind) && /^https?:\/\//i.test(target));
}

/** Quote-aware scan on raw XML for start/self-closing tags matching a local name. */
function extractXmlElementAttrBlocks(xml: string, localName: string): string[] | null {
  const blocks: string[] = [];
  const lowerLocal = localName.toLowerCase();
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    const posStart = lt + 1;
    if (posStart >= xml.length) return null;
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      if (end < 0) return null;
      i = end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      if (end < 0) return null;
      i = end + 3;
      continue;
    }
    const ch = xml[posStart]!;
    if (ch === "?") {
      const end = xml.indexOf("?>", posStart + 1);
      if (end < 0) return null;
      i = end + 2;
      continue;
    }
    if (ch === "!" || ch === "/") {
      const end = xml.indexOf(">", posStart);
      if (end < 0) return null;
      i = end + 1;
      continue;
    }
    let pos = posStart;
    const nameStart = pos;
    while (pos < xml.length && /[A-Za-z0-9_.:-]/.test(xml[pos]!)) pos++;
    const tagName = xml.slice(nameStart, pos);
    const colon = tagName.lastIndexOf(":");
    const tagLocal = (colon >= 0 ? tagName.slice(colon + 1) : tagName).toLowerCase();

    // Advance to the closing '>' while respecting single- and double-quoted attribute values.
    let quote: string | null = null;
    const attrsStart = pos;
    let gt = -1;
    while (pos < xml.length) {
      const c = xml[pos]!;
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === ">") {
        gt = pos;
        break;
      }
      pos++;
    }
    if (gt < 0 || quote !== null) return null;
    if (tagLocal === lowerLocal) {
      blocks.push(xml.slice(attrsStart, gt));
    }
    i = gt + 1;
  }
  return blocks;
}

/**
 * Tokenize raw element attributes before entity decoding, rejecting malformed syntax
 * or duplicate attribute names (case-insensitive local name) fail-closed.
 */
function parseXmlAttributes(attrText: string): Map<string, string> | null {
  const attrs = new Map<string, string>();
  const trimmed = attrText.replace(/\s*\/\s*$/, "");
  let i = 0;
  while (i < trimmed.length) {
    while (i < trimmed.length && /\s/.test(trimmed[i]!)) i++;
    if (i >= trimmed.length) break;

    const nameStart = i;
    while (i < trimmed.length && /[A-Za-z0-9_.:-]/.test(trimmed[i]!)) i++;
    const rawName = trimmed.slice(nameStart, i);
    const nameMatch = /^(?:[A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)$/.exec(rawName);
    if (!nameMatch) return null;
    const localName = nameMatch[1]!.toLowerCase();
    if (attrs.has(localName)) return null;

    while (i < trimmed.length && /\s/.test(trimmed[i]!)) i++;
    if (trimmed[i] !== "=") return null;
    i++;
    while (i < trimmed.length && /\s/.test(trimmed[i]!)) i++;

    const quote = trimmed[i];
    if (quote !== '"' && quote !== "'") return null;
    i++;
    const valStart = i;
    const closeIdx = trimmed.indexOf(quote, i);
    if (closeIdx < 0) return null;
    const rawValue = trimmed.slice(valStart, closeIdx);
    i = closeIdx + 1;
    if (i < trimmed.length && !/\s/.test(trimmed[i]!)) return null;

    attrs.set(localName, decodeXmlEntities(rawValue).trim());
  }
  return attrs;
}

function isSafeRelsXml(xml: string): boolean {
  const decoded = decodeXmlEntities(xml);
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml) || /<!(?:DOCTYPE|ENTITY)\b/i.test(decoded)) {
    return false;
  }
  const relBlocks = extractXmlElementAttrBlocks(xml, "Relationship");
  if (relBlocks === null) return false;

  let externalCount = 0;
  for (const attrText of relBlocks) {
    const attrs = parseXmlAttributes(attrText);
    if (attrs === null) return false;
    const targetMode = attrs.get("targetmode") ?? "";
    if (targetMode.toLowerCase() === "external") {
      externalCount++;
      if (!isSafeExternalTarget(attrs.get("type") ?? "", attrs.get("target") ?? "")) return false;
    }
  }

  // Fail closed if TargetMode="External" appears anywhere outside parsed Relationship tags.
  const rawExternalMatches = decoded.match(/\bTargetMode\s*=\s*(?:"External"|'External')/gi) ?? [];
  if (rawExternalMatches.length > externalCount) return false;
  return true;
}

function isSafeContentTypesXml(xml: string): boolean {
  const decoded = decodeXmlEntities(xml);
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml) || /<!(?:DOCTYPE|ENTITY)\b/i.test(decoded)) {
    return false;
  }
  if (!/<Types\b/i.test(xml)) return false;
  const forbidden = /macroEnabled|vbaProject|activeX|oleObject|x-oleobject|macrosheet/i;
  if (forbidden.test(xml) || forbidden.test(decoded)) {
    return false;
  }
  return true;
}

/**
 * Which Office part folder ("word/", "xl/" or "ppt/") a ZIP's central directory
 * lists, or null: not OOXML ([Content_Types].xml missing), more than one kind,
 * macro/ActiveX/OLE/remote-template parts, Zip64, decompression bombs, or
 * damaged/mismatched directory records. Chart data and workbooks embedded as
 * Office files of their own are ordinary content.
 */
async function officeFolder(source: ByteSource): Promise<string | null> {
  const tailLength = Math.min(source.size, 22 + 0xffff);
  const tail = await source.read(source.size - tailLength, tailLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) === EOCD_SIGNATURE && i + 22 + u16(tail, i + 20) === tail.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  if (eocd >= 20 && u32(tail, eocd - 20) === ZIP64_LOCATOR_SIGNATURE) return null;

  const disk = u16(tail, eocd + 4);
  const cdDisk = u16(tail, eocd + 6);
  const diskEntries = u16(tail, eocd + 8);
  const entries = u16(tail, eocd + 10);
  const cdSize = u32(tail, eocd + 12);
  const cdOffset = u32(tail, eocd + 16);
  if (disk !== 0 || cdDisk !== 0 || diskEntries !== entries) return null;
  if (entries === 0 || entries > MAX_ZIP_ENTRIES || entries === 0xffff) return null;
  if (cdSize === 0xffffffff || cdOffset === 0xffffffff) return null;
  const eocdAbs = source.size - tailLength + eocd;
  if (cdSize > MAX_CENTRAL_DIRECTORY || cdOffset + cdSize > eocdAbs) return null;

  const cd = await source.read(cdOffset, cdSize);
  if (cd.length !== cdSize) return null;

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const folders = new Set<string>();
  const seenNames = new Set<string>();
  const partsToInspect: ZipPart[] = [];
  let contentTypesPart: ZipPart | null = null;
  let totalUncompressed = 0;
  let p = 0;

  for (let n = 0; n < entries; n++) {
    if (p + 46 > cd.length || u32(cd, p) !== CENTRAL_SIGNATURE) return null;
    const method = u16(cd, p + 10);
    const compSize = u32(cd, p + 20);
    const uncompSize = u32(cd, p + 24);
    const nameLength = u16(cd, p + 28);
    const extraLength = u16(cd, p + 30);
    const commentLength = u16(cd, p + 32);
    const localOffset = u32(cd, p + 42);
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
      return null;
    }
    if (p + 46 + nameLength + extraLength + commentLength > cd.length) return null;

    const nameBytes = cd.subarray(p + 46, p + 46 + nameLength);
    let rawName: string;
    try {
      rawName = decoder.decode(nameBytes);
    } catch {
      return null;
    }
    if (extraLength > 0) {
      const extra = cd.subarray(p + 46 + nameLength, p + 46 + nameLength + extraLength);
      if (!checkInfoZipUnicodeExtra(extra, nameBytes, rawName)) return null;
    }

    const norm = rawName.replace(/\\/g, "/");
    if (
      !norm ||
      norm.includes("\0") ||
      norm.startsWith("/") ||
      /^[A-Za-z]:/.test(norm) ||
      /(?:^|\/)\.\.(?:$|\/)/.test(norm)
    ) {
      return null;
    }
    const lower = norm.toLowerCase();
    if (seenNames.has(lower)) return null;
    seenNames.add(lower);

    totalUncompressed += uncompSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) return null;
    if (uncompSize > 1024 && uncompSize > Math.max(compSize, 1) * MAX_COMPRESSION_RATIO) {
      return null;
    }

    if (
      /(?:^|\/)(?:vbaproject\.bin|vbadata\.xml)$/i.test(norm) ||
      /(?:^|\/)(?:macrosheets|activex)\//i.test(norm) ||
      (/(?:^|\/)embeddings\//i.test(norm) && !/(?:\/|\.(?:docx|xlsx|pptx|rels))$/i.test(norm))
    ) {
      return null;
    }

    const part: ZipPart = { name: norm, rawName, method, compSize, uncompSize, localOffset };
    if (norm === "[Content_Types].xml") contentTypesPart = part;
    else if (lower.endsWith(".rels")) partsToInspect.push(part);

    for (const { folder } of Object.values(OFFICE)) {
      if (norm.startsWith(folder)) folders.add(folder);
    }
    p += 46 + nameLength + extraLength + commentLength;
  }

  if (p !== cd.length || !contentTypesPart || folders.size !== 1) return null;

  const ctXml = await readZipEntryText(source, contentTypesPart, cdOffset);
  if (ctXml === null || !isSafeContentTypesXml(ctXml)) return null;

  for (const relsPart of partsToInspect) {
    const relsXml = await readZipEntryText(source, relsPart, cdOffset);
    if (relsXml === null || !isSafeRelsXml(relsXml)) return null;
  }

  return [...folders][0]!;
}

const MSI_CLSID = [
  0x84, 0x10, 0x0c, 0x00, 0x00, 0x00, 0x00, 0x00, 0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46,
];
const FORBIDDEN_CFB_ENTRIES = new Set([
  "worddocument",
  "workbook",
  "powerpoint document",
  "current user",
  "_vba_project_cur",
  "vba",
  "encryptedpackage",
  "encryptioninfo",
  "_columns",
  "_tables",
  "_stringpool",
  "_stringdata",
]);

/**
 * Where the sector table of an OLE2 file lies: 109 places in the header, then a
 * chain of further sectors once the file passes about 7 MB. Null when damaged.
 */
async function cfbFatSectors(
  source: ByteSource,
  header: Uint8Array,
  sectorSize: number,
): Promise<number[] | null> {
  const END_OF_CHAIN = 0xfffffffe;
  const UNUSED = 0xffffffff;
  const perSector = sectorSize / 4 - 1;
  const longestChain = Math.ceil(source.size / sectorSize / perSector);
  const found: number[] = [];
  const take = (table: Uint8Array, at: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const sector = u32(table, at + i * 4);
      if (sector !== UNUSED && sector !== END_OF_CHAIN) found.push(sector);
    }
  };
  take(header, 76, 109);
  let next = u32(header, 68);
  for (let links = 0; next !== END_OF_CHAIN && next !== UNUSED; links++) {
    if (links >= longestChain) return null;
    const table = await source.read((next + 1) * sectorSize, sectorSize);
    if (table.length !== sectorSize) return null;
    take(table, 0, perSector);
    next = u32(table, perSector * 4);
  }
  return found;
}

/** Verify an OLE2 CFBF container is an Outlook `.msg` (not `.msi`, `.doc`, `.xls`, `.ppt`, or encrypted OOXML). */
async function isOutlookMsgCfb(source: ByteSource): Promise<boolean> {
  if (source.size < 512) return false;
  const header = await source.read(0, 512);
  if (header.length < 512) return false;

  const sectorShift = u16(header, 30);
  if (sectorShift !== 9 && sectorShift !== 12) return false;
  const sectorSize = 1 << sectorShift;
  const entriesPerFatSector = sectorSize / 4;
  const firstDirSector = u32(header, 48);
  const firstFatSector = u32(header, 76);
  if (firstDirSector === 0xfffffffe || firstFatSector === 0xfffffffe) return false;

  const fatSectors = await cfbFatSectors(source, header, sectorSize);
  if (fatSectors === null || fatSectors.length === 0) return false;

  const fatBuffers: Uint8Array[] = [];
  for (const fatSec of fatSectors) {
    const fatOffset = (fatSec + 1) * sectorSize;
    if (fatOffset + sectorSize > source.size) return false;
    const bytes = await source.read(fatOffset, sectorSize);
    if (bytes.length !== sectorSize) return false;
    fatBuffers.push(bytes);
  }
  const totalFatEntries = fatBuffers.length * entriesPerFatSector;
  const readFat = (sec: number): number => {
    const bufIdx = Math.floor(sec / entriesPerFatSector);
    const entryIdx = sec % entriesPerFatSector;
    return u32(fatBuffers[bufIdx]!, entryIdx * 4);
  };

  let sector = firstDirSector;
  const visited = new Set<number>();
  let sawMapiEntry = false;
  let inspectedEntries = 0;
  // A message to a long list of people, or with many attachments, has thousands of entries.
  const MAX_DIR_SECTORS = 4096;
  const MAX_DIR_ENTRIES = 16_384;

  while (sector !== 0xfffffffe) {
    if (sector >= 0xfffffffa) return false;
    if (visited.has(sector) || visited.size >= MAX_DIR_SECTORS) return false;
    visited.add(sector);

    const dirOffset = (sector + 1) * sectorSize;
    if (dirOffset + sectorSize > source.size) return false;
    const dirSec = await source.read(dirOffset, sectorSize);
    if (dirSec.length !== sectorSize) return false;

    for (let off = 0; off + 128 <= dirSec.length; off += 128) {
      if (inspectedEntries >= MAX_DIR_ENTRIES) return false;
      inspectedEntries++;
      const objType = dirSec[off + 66]!;
      if (objType === 0) continue;
      if (objType === 5 && off === 0 && visited.size === 1) {
        const clsid = dirSec.subarray(off + 80, off + 96);
        if (MSI_CLSID.every((b, idx) => clsid[idx] === b)) return false;
      }
      const nameLen = u16(dirSec, off + 64);
      if (nameLen < 2 || nameLen > 64 || nameLen % 2 !== 0) continue;
      const rawDecoded = Buffer.from(dirSec.subarray(off, off + nameLen - 2))
        .toString("utf16le")
        .replace(/\0+$/, "");
      if (rawDecoded.includes("\0")) return false;
      const rawName = rawDecoded.trim();
      const lower = rawName.toLowerCase();
      if (FORBIDDEN_CFB_ENTRIES.has(lower)) return false;
      if (lower === "__properties_version1.0" || lower.startsWith("__substg1.0_")) {
        sawMapiEntry = true;
      }
    }

    if (sector >= totalFatEntries) return false;
    sector = readFat(sector);
  }

  return sawMapiEntry;
}

/**
 * The whole file decoded as UTF-8 (a BOM is allowed): its first line, or null
 * when it is not valid UTF-8 or holds a NUL byte (binary data).
 */
async function readUtf8Text(source: ByteSource): Promise<string | null> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunk = 64 * 1024;
  let firstLine: string | null = null;
  let pending = "";
  try {
    for (let offset = 0; offset < source.size; offset += chunk) {
      const bytes = await source.read(offset, Math.min(chunk, source.size - offset));
      if (bytes.includes(0)) return null;
      const text = decoder.decode(bytes, { stream: true });
      if (firstLine === null) {
        pending += text;
        const end = pending.search(/\r?\n/);
        if (end >= 0) firstLine = pending.slice(0, end);
        else if (pending.length > 4096) firstLine = pending.slice(0, 4096);
      }
    }
    const rest = decoder.decode();
    if (firstLine === null) firstLine = pending + rest;
  } catch {
    return null;
  }
  return firstLine.replace(/^\uFEFF/, "");
}
