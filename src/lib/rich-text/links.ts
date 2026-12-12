/**
 * The one link rule for rich text (ADR-0025): absolute http, https or mailto
 * URLs only. Shared by the editor (Tiptap's isAllowedUri, the link dialog) and
 * the server sanitiser, so what the toolbar can create is exactly what storage
 * keeps. Control characters and whitespace are ignored while checking, the way
 * browsers ignore them when they parse a scheme ("java\tscript:").
 */
const ALLOWED_SCHEME = /^(?:https?:\/\/|mailto:)/i;

// Built from code points so the source carries no control characters.
const IGNORED_IN_SCHEME = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(32)}${String.fromCharCode(127)}-${String.fromCharCode(159)}]`,
  "g",
);

export function isAllowedLinkHref(href: string): boolean {
  return ALLOWED_SCHEME.test(href.replace(IGNORED_IN_SCHEME, ""));
}

/**
 * Links to this PC (ADR-0075): a folder to show in Explorer, or a document to open
 * in whatever opens it. Stored as data-local-path on an <a> with no href, never a
 * file: URL. Only drive paths ("C:\Users\...\CIUSS Pilot 2025"); UNC shares are
 * refused because opening one sends Windows credentials to that host. Programs,
 * scripts and macro documents are refused by extension, so following a link can
 * start no code. The desktop main process repeats every check before it opens.
 */
export const BLOCKED_LOCAL_EXTENSIONS: readonly string[] = [
  "exe",
  "bat",
  "cmd",
  "com",
  "ps1",
  "msi",
  "msp",
  "lnk",
  "vbs",
  "vbe",
  "js",
  "jse",
  "wsf",
  "wsh",
  "scr",
  "pif",
  "reg",
  "hta",
  "cpl",
  "jar",
  "msc",
  "sh",
  "url",
  "scf",
  "chm",
  "dll",
  "ocx",
  "sys",
  "iso",
  "vhd",
  "vhdx",
  "library-ms",
  "search-ms",
  "settingcontent-ms",
  "appref-ms",
  "application",
  "gadget",
  "inf",
  "ins",
  "isp",
  "jnlp",
  "mht",
  "mhtml",
  "msh",
  "msh1",
  "msh2",
  "mshxml",
  "msix",
  "msixbundle",
  "appx",
  "appxbundle",
  "diagcab",
  "py",
  "pyw",
  "psm1",
  "ps1xml",
  "psc1",
  "sct",
  "shs",
  "vb",
  "ws",
  "wsc",
  "xbap",
  "xll",
  "docm",
  "dotm",
  "xlsm",
  "xltm",
  "xlam",
  "pptm",
  "potm",
  "ppam",
  "ppsm",
  "sldm",
  "website",
  "contact",
  "theme",
  "rdp",
  "ica",
  "img",
  "cab",
  "slk",
  "iqy",
  "mjs",
  "cjs",
  "msu",
  "xlsb",
  "html",
  "htm",
  "svg",
  "xhtml",
  "inetloc",
  "accde",
  "accdr",
  "mdb",
  "mde",
  "wll",
  "ps2",
  "psc2",
  "cdxml",
  "msh1xml",
  "msh2xml",
  "cer",
  "crt",
  "pfx",
];

export type LocalPathProblem = "invalid" | "executable";

const DRIVE_PATH = /^[A-Za-z]:[\\/]/;
const UNSAFE_IN_PATH = /[<>"|?*:{}]/;
const MAX_LOCAL_PATH = 260;
const DOS_DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
// Invisible, Unicode-space, variation-selector and direction-changing characters let the path shown differ from the path opened.
const INVISIBLE_IN_PATH = new RegExp(
  "[\\u00A0\\u00AD\\u034F\\u061C\\u180E\\u2000-\\u200F\\u2028-\\u202F\\u205F-\\u206F\\uFE00-\\uFE0F\\uFEFF\\u3000]",
);

export function hasInvisiblePathChars(value: string): boolean {
  return INVISIBLE_IN_PATH.test(value);
}

/** Why a local path is refused, or null when it may be kept and opened. */
export function localPathProblem(input: string): LocalPathProblem | null {
  // Check invisible/BiDi/exotic whitespace BEFORE .trim() so edge spoofing characters are refused.
  if (hasInvisiblePathChars(input)) return "invalid";
  const path = input.trim();
  if (!DRIVE_PATH.test(path) || path.length > MAX_LOCAL_PATH) return "invalid";
  if (new RegExp(IGNORED_IN_SCHEME.source).test(path.replace(/ /g, ""))) return "invalid";
  if (UNSAFE_IN_PATH.test(path.slice(2))) return "invalid";
  const segments = path.slice(3).split(/[\\/]/);
  // Windows reads a segment of only dots and spaces as "." or "..", which node does not,
  // and resolves DOS device names (CON, NUL, COM1-9, LPT1-9) anywhere in the path.
  for (const segment of segments) {
    if (/^[. ]+$/.test(segment)) return "invalid";
    const trimmedSeg = segment.replace(/[. ]+$/, "");
    if (trimmedSeg && DOS_DEVICE_NAME.test(trimmedSeg)) return "invalid";
  }
  // Windows drops trailing dots and spaces, so "run.exe. " still runs run.exe.
  const last = (segments.filter((segment) => segment !== "").at(-1) ?? "").replace(/[. ]+$/, "");
  const extension = last.includes(".") ? last.slice(last.lastIndexOf(".") + 1).toLowerCase() : "";
  return BLOCKED_LOCAL_EXTENSIONS.includes(extension) ? "executable" : null;
}

export function isAllowedLocalPath(input: string): boolean {
  return localPathProblem(input) === null;
}

/**
 * Where a pasted text holds a folder path to turn into a link (ADR-0075). A Windows path may
 * contain spaces, so there is no way to tell where one ends inside a sentence: a line counts only
 * when the whole of it is a path. That is the gesture the client makes — copy a folder path from
 * Explorer, paste it into a note — and a path mentioned mid-sentence stays plain text.
 */
export function localPathPasteRanges(text: string): { index: number; text: string }[] {
  const ranges: { index: number; text: string }[] = [];
  let at = 0;
  for (const line of text.split("\n")) {
    const path = line.trim();
    if (path !== "" && isAllowedLocalPath(path))
      ranges.push({ index: at + line.indexOf(path), text: path });
    at += line.length + 1;
  }
  return ranges;
}

export type LinkTarget = { kind: "url"; href: string } | { kind: "localPath"; path: string };

/** The link dialog's reading of typed input: a URL, a local folder, or why neither. */
export function parseLinkInput(
  input: string,
): LinkTarget | { kind: "refused"; reason: LocalPathProblem } {
  const value = input.trim();
  if (DRIVE_PATH.test(value)) {
    const reason = localPathProblem(value);
    return reason ? { kind: "refused", reason } : { kind: "localPath", path: value };
  }
  const href = normaliseLinkInput(value);
  return href ? { kind: "url", href } : { kind: "refused", reason: "invalid" };
}

/**
 * What the link dialog stores for typed input: trimmed; a bare address
 * ("example.com/page") becomes https; an e-mail address becomes mailto.
 * Returns null when the result is still not an allowed link.
 */
export function normaliseLinkInput(input: string): string | null {
  const value = input.trim();
  if (value === "") return null;
  if (isAllowedLinkHref(value)) return value;
  // Any other explicit scheme (javascript:, data:, ftp:, tel:) is refused; a
  // colon before digits is a port ("example.com:8080"), not a scheme.
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(value)) return null;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(value)) return `mailto:${value}`;
  if (/^[^\s/]+\.[^\s/]+/.test(value) && !value.startsWith("/")) return `https://${value}`;
  return null;
}

export type OpenLocalPathResult = { ok: true } | { ok: false; reason: "notFound" | "refused" };

/** A folder link has no href, so it needs these to be reachable by keyboard. */
export const LOCAL_PATH_LINK_ATTRIBUTES = { tabindex: "0", role: "link" } as const;
