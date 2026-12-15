/**
 * Document numbering. The pattern is the user's own (settings decision 2): four tokens, each
 * replaced by what the project and the report supply, and a separator that collapses where a
 * token is empty — so a workspace that sets no prefix gets `PROJECT-CODE-0001`, not `-PROJECT-…`.
 *
 * `usp_GovernanceReport_CreateDraft` takes the number for real, inside the project lock, because
 * only the database can say which sequence number is free. This module performs the same
 * expansion for the preview the author sees before they press the button, which is why the two
 * must agree: the four tokens, the four-digit sequence and the collapse rule are all here.
 */

/** The four tokens a pattern may use. */
export interface DocumentNumberParts {
  /** The workspace's prefix. Empty by default. */
  prefix: string;
  /** The project's own code, or a short token made from its name (`projectToken`). */
  project: string;
  /** The report's three-letter code, e.g. `HGR`. */
  code: string;
  /** Which document of that type this is, counting from one. */
  seq: number;
}

/** The longest token made from a project's name. */
export const PROJECT_TOKEN_MAX = 8;

/** One word's letters and digits (plain ASCII, as the procedure reads them). */
const alphanumerics = (word: string) => word.replace(/[^A-Za-z0-9]/g, "");

/**
 * What stands for the project in a document number. Its code when it has one. Without one, a
 * short token from its name, never the name cut off part-way: the initials of its words
 * ("Container Platform Migration (Kubernetes)" reads CPMK), or a one-word name itself ("ATLAS"),
 * in capitals and at most eight characters. `usp_GovernanceReport_CreateDraft` makes the same
 * token the same way, so the preview shows the number the report gets.
 */
export function projectToken(code: string | null | undefined, name: string): string {
  const own = code?.trim() ?? "";
  if (own !== "") return own;
  const words = name.split(" ").filter((word) => /[A-Za-z0-9]/.test(word));
  const token =
    words.length === 1
      ? alphanumerics(words[0]!)
      : words.map((word) => alphanumerics(word).charAt(0)).join("");
  return token.toUpperCase().slice(0, PROJECT_TOKEN_MAX);
}

/** The pattern used when a workspace has not set one. */
export const DEFAULT_DOCUMENT_NUMBER_PATTERN = "{PREFIX}-{PROJECT}-{CODE}-{SEQ}";

/** How many digits a sequence number is padded to. */
export const SEQUENCE_DIGITS = 4;

/** The longest document number the register holds. */
export const DOCUMENT_NUMBER_MAX = 120;

/** The longest each token can become: the prefix limit, the project code or the first 40
 * characters of its name, a report code, and an INT's digits. */
const TOKEN_LONGEST: Readonly<Record<string, number>> = {
  "{PREFIX}": 32,
  "{PROJECT}": 40,
  "{CODE}": 3,
  "{SEQ}": 10,
};

/** Pad a sequence number the way the templates do: 1 reads as 0001. */
export function formatSequence(seq: number): string {
  const safe = Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : 1;
  return String(safe).padStart(SEQUENCE_DIGITS, "0");
}

/**
 * Take out the characters a document number cannot carry — anything that is not a letter, a
 * digit, a space, a dot or a hyphen — and collapse the runs of space a removal leaves behind.
 */
export function sanitiseToken(value: string): string {
  return value
    .replace(/[^\p{L}\p{N} .-]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Collapse the separators an empty token leaves behind, and trim the ends. */
function collapseSeparators(value: string): string {
  let result = value;
  while (result.includes("--")) result = result.replace(/--/g, "-");
  return result.replace(/^-+/, "").replace(/-+$/, "").trim();
}

/**
 * Expand a pattern into a document number. An unknown token is left as it is, so a typo in the
 * settings shows itself rather than disappearing.
 */
export function expandDocumentNumber(pattern: string, parts: DocumentNumberParts): string {
  const source = pattern.trim() === "" ? DEFAULT_DOCUMENT_NUMBER_PATTERN : pattern;
  const expanded = source
    .replace(/\{PREFIX\}/g, sanitiseToken(parts.prefix))
    .replace(/\{PROJECT\}/g, sanitiseToken(parts.project).slice(0, TOKEN_LONGEST["{PROJECT}"]))
    .replace(/\{CODE\}/g, sanitiseToken(parts.code))
    .replace(/\{SEQ\}/g, formatSequence(parts.seq));
  const collapsed = collapseSeparators(expanded);
  if (collapsed === "") return `${sanitiseToken(parts.code)}-${formatSequence(parts.seq)}`;
  return collapsed.slice(0, DOCUMENT_NUMBER_MAX);
}

/**
 * The longest number a pattern can make, so a pattern that would push the sequence past the end
 * of the register's column is refused when it is saved. The database matches tokens whatever their
 * case, so this does too.
 */
export function longestDocumentNumber(pattern: string): number {
  let rest = pattern.trim();
  let longest = 0;
  for (const [token, width] of Object.entries(TOKEN_LONGEST)) {
    const parts = rest.split(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
    longest += (parts.length - 1) * width;
    rest = parts.join("");
  }
  return longest + rest.length;
}
