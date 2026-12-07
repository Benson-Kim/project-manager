import type { CrossLinkItem } from "./cross-link";
import type { PageNoteItem } from "./page-note";

/**
 * A screen's stickies read while the page itself is built, with the scope they were read for.
 * The board shows them on the first paint and only asks the server again once the screen moves
 * somewhere this does not cover.
 */
export type StickyPreload = {
  scopeKey: string;
  links: CrossLinkItem[];
  notes: PageNoteItem[];
};
