/**
 * Placeholder tokens in text a person writes once and uses many times (ADR-0093): `{{name}}`,
 * a letter then letters or digits, nothing else inside the braces. Which names exist and what they
 * stand for belongs to the feature that offers them; this module only reads and replaces them.
 * Isomorphic and free of the sanitiser, so the editor and the server share one reading.
 */

const TOKEN = /\{\{([A-Za-z][A-Za-z0-9]*)\}\}/g;

export function placeholderToken(name: string): string {
  return `{{${name}}}`;
}

export interface PlaceholderRange {
  name: string;
  from: number;
  to: number;
}

/** Where each token of a known name sits in the text, in order. Unknown names are left out. */
export function placeholderRanges(text: string, known: ReadonlySet<string>): PlaceholderRange[] {
  const found: PlaceholderRange[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const name = match[1]!;
    if (known.has(name)) found.push({ name, from: match.index, to: match.index + match[0].length });
  }
  return found;
}

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ENTITIES[ch]!);
}

/**
 * Every token whose name has a value replaced by it; a token of any other name stays exactly as
 * typed. In "html" mode each value is escaped, so a value can only ever be text. Only own keys
 * count, so a name such as `constructor` is never read off the object's prototype.
 */
export function resolvePlaceholders(
  text: string,
  values: Readonly<Record<string, string>>,
  mode: "html" | "text",
): string {
  return text.replace(TOKEN, (token, name: string) => {
    if (!Object.hasOwn(values, name)) return token;
    const value = values[name] ?? "";
    return mode === "html" ? escapeHtml(value) : value;
  });
}
