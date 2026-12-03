/**
 * @ mentions (client note 2026-12-01). A mention is stored as
 * `<span data-mention="12">@Gary Cantrall</span>`: the id names a stakeholder,
 * and 0 names a guest, who has no row to reach. The name inside is ordinary
 * text and is escaped like any other — nothing in a mention is trusted, and
 * the id is the only thing read back.
 *
 * Who may be mentioned is decided where the people are read, never here: the
 * suggestion list is the project's own stakeholders and the meeting's guests,
 * and the index proc filters by project access again, so a mention can never
 * address somebody on a project the writer cannot see.
 */

export const MENTION_ATTRIBUTE = "data-mention";

/** A guest: mentioned by name in the text, with no stakeholder row behind them. */
export const GUEST_MENTION_ID = 0;

const ID = /^(?:0|[1-9]\d{0,9})$/;

export function isMentionId(value: string | null | undefined): boolean {
  return typeof value === "string" && ID.test(value);
}

/** The mention id as a number, or null when it is not one. */
export function mentionId(value: string | null | undefined): number | null {
  return isMentionId(value) ? Number(value) : null;
}

/**
 * The stakeholders a saved document mentions, each once, in the order they
 * appear. Guests are left out: a mention row exists to tell somebody they are
 * needed, and a guest has nobody to tell. Read the sanitised HTML, never the
 * raw input.
 */
export function mentionedStakeholderIds(html: string): number[] {
  const found: number[] = [];
  const seen = new Set<number>();
  const pattern = new RegExp(`${MENTION_ATTRIBUTE}="(\\d{1,10})"`, "g");
  for (const match of html.matchAll(pattern)) {
    const id = mentionId(match[1]);
    if (id === null || id === GUEST_MENTION_ID || seen.has(id)) continue;
    seen.add(id);
    found.push(id);
  }
  return found;
}

/** The text a mention shows: one line, trimmed, and never long enough to hide markup. */
export const MENTION_LABEL_MAX = 120;

export function mentionLabel(label: string): string {
  return label.replace(/\s+/g, " ").trim().slice(0, MENTION_LABEL_MAX);
}
