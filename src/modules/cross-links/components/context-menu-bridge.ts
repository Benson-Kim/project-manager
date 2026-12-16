"use client";

import { createContext, useContext } from "react";
import { messages } from "@/lib/messages";
import type { CrossLinkItem } from "../schemas/cross-link";
import type { LocationAnchor, StickyColor } from "../schemas/location";
import type { PageNoteItem } from "../schemas/page-note";
import type { Passage } from "../schemas/passage";
import type { EndpointWithLabel } from "../schemas/cross-link";
import type { PendingCrossLinkSource } from "./pending-link-storage";

/** A screen that shows one of its pages at a time, and can say where a passage is among them. */
export interface PassagePages {
  /** Whether the words are on a page that is not the one shown. */
  elsewhere: (passage: Passage) => boolean;
  /** Turns to the page the words are on. */
  open: (passage: Passage) => void;
}

export interface CrossLinkMenuContextValue {
  location: LocationAnchor | null;
  pageLabel: string;
  pendingSource: PendingCrossLinkSource | null;
  links: CrossLinkItem[];
  /** The row or card that carries each link's mark now, by `crossLinkKey`. */
  rowOfLink: ReadonlyMap<string, string>;
  notes: PageNoteItem[];
  loading: boolean;
  currentUserId: number | null;
  openAddPageNote: (endpoint?: EndpointWithLabel | null) => void;
  startCrossLink: (endpoint?: EndpointWithLabel | null) => void;
  completeCrossLink: (endpoint?: EndpointWithLabel | null) => void;
  cancelPendingCrossLink: () => void;
  openEditCrossLink: (link: CrossLinkItem) => void;
  openDeleteCrossLink: (link: CrossLinkItem) => void;
  changeCrossLink: (
    link: CrossLinkItem,
    change: { noteText?: string | null; color?: StickyColor },
  ) => void;
  refresh: () => void;
  /** Told by a screen of several pages, and again with null when it leaves. */
  setPassagePages: (pages: PassagePages | null) => void;
}

export const CrossLinkMenuContext = createContext<CrossLinkMenuContextValue | null>(null);

export type CrossLinkMenuItemId = "complete" | "pickTarget" | "discard" | "addPageNote";

/**
 * The cross-link entries of every right-click menu, in order: finishing the waiting link only
 * where it can be finished, discarding it only while one waits.
 */
export function crossLinkMenuItems(state: {
  pending: boolean;
  canComplete: boolean;
}): CrossLinkMenuItemId[] {
  const items: CrossLinkMenuItemId[] = [];
  if (state.pending && state.canComplete) items.push("complete");
  items.push("pickTarget");
  if (state.pending) items.push("discard");
  items.push("addPageNote");
  return items;
}

export interface CrossLinkMenuEntry {
  id: CrossLinkMenuItemId;
  slug: string;
  label: string;
  run: () => void;
}

export function crossLinkMenuEntries(
  menu: Pick<
    CrossLinkMenuContextValue,
    | "pendingSource"
    | "startCrossLink"
    | "completeCrossLink"
    | "cancelPendingCrossLink"
    | "openAddPageNote"
  >,
  endpoint: EndpointWithLabel,
  canComplete: boolean,
  close: () => void,
): CrossLinkMenuEntry[] {
  const { pendingSource } = menu;
  const entry = (id: CrossLinkMenuItemId): CrossLinkMenuEntry => {
    switch (id) {
      case "complete":
        return {
          id,
          slug: "complete-link",
          label: (endpoint.passage
            ? messages.crossLinks.completePassageLinkMenu
            : messages.crossLinks.completeCrossLinkWithMenu)(
            (pendingSource?.label ?? "").slice(0, 40),
          ),
          run: () => {
            close();
            menu.completeCrossLink(endpoint);
          },
        };
      case "pickTarget":
        return {
          id,
          slug: "add-link",
          label: endpoint.passage
            ? messages.crossLinks.addPassageLinkMenu
            : messages.crossLinks.addCrossLinkMenu,
          run: () => {
            close();
            menu.startCrossLink(endpoint);
          },
        };
      case "discard":
        return {
          id,
          slug: "discard-link",
          label: messages.crossLinks.discardCrossLinkMenu,
          run: () => {
            close();
            menu.cancelPendingCrossLink();
          },
        };
      case "addPageNote":
        return {
          id,
          slug: "add-note",
          label: messages.crossLinks.addPageNoteMenu,
          run: () => {
            close();
            menu.openAddPageNote(endpoint);
          },
        };
    }
  };
  return crossLinkMenuItems({ pending: pendingSource !== null, canComplete }).map(entry);
}

export function useCrossLinkMenu(): CrossLinkMenuContextValue | null {
  return useContext(CrossLinkMenuContext);
}
