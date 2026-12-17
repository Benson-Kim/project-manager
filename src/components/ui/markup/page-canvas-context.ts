"use client";

import { createContext, useContext } from "react";
import type { MarkupShape } from "@/lib/markup/schema";
import type { GalleryItem } from "@/lib/markup/shape-catalogue";
import type { StorePicture } from "./markup-board";

/**
 * A page that is one canvas (ADR-0095): the text's Shapes button puts a shape on the page rather
 * than in a drawing of its own, and a drawing made before can be moved onto it.
 */
export interface PageCanvasTarget {
  /** A shape or line from the gallery, to be placed on the page by a click or a drag. */
  pick: (item: GalleryItem) => void;
  /** A drawing's marks put on the page where they are now; `at` is its box on screen. */
  lift: (marks: readonly MarkupShape[], at: DOMRect) => boolean;
  /** Stores the file of a picture pasted into one of the page's drawings. */
  storePicture: StorePicture;
}

export const PageCanvasContext = createContext<PageCanvasTarget | null>(null);

export const usePageCanvas = () => useContext(PageCanvasContext);
