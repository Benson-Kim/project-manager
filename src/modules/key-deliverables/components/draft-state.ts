import type { Followed } from "@/lib/edit-row-version";

/** A box's copy of its value: the text in it, what its typing started from, and whether it was refused. */
export interface DraftState {
  draft: string;
  opened: Followed<number, string>;
  refused: boolean;
}

export const draftFrom = (value: string, rowVer: number): DraftState => ({
  draft: value,
  opened: { value, rowVer },
  refused: false,
});

export const draftSent = ({ draft, opened }: DraftState): DraftState => ({
  draft,
  opened: { value: draft, rowVer: opened.rowVer },
  refused: false,
});

/** The refused text goes back over what it started from, unless more was typed since. */
export const draftRefused = (
  state: DraftState,
  sent: string,
  from: Followed<number, string>,
  typedSince: boolean,
): DraftState => ({ draft: typedSince ? state.draft : sent, opened: from, refused: true });

export const draftServed = (
  state: DraftState,
  value: string,
  rowVer: number,
  focused: boolean,
): DraftState => (focused || state.refused ? state : draftFrom(value, rowVer));

/** Refused text is sent again only when the person asks (Enter, Tab) or types more. */
export const draftToSend = (
  state: DraftState,
  value: string,
  edited: boolean,
  asked: boolean,
): boolean => state.draft !== value && (edited || (asked && state.refused));
