"use client";

import { useEffect, useRef, useState } from "react";
import type { Passage } from "../schemas/passage";
import { openDialogs, shapeFor, wordFinder } from "./passage-dom";

/** The end of a passage's words on their page, measured from the corner of the stickies' frame. */
export interface WordPlace {
  /** The frame it is measured in: the page's own, or a dialog open over it. */
  frame: Element;
  x: number;
  top: number;
  bottom: number;
}

/** `away` while the words are scrolled out of sight in a box of their own; null when not found. */
export type WordPlaces = ReadonlyMap<string, WordPlace | "away" | null>;

/** One end to keep a place for: its words, or the shape it was made on when it has none. */
export interface PlacedEnd {
  key: string;
  passage: Passage | null;
  anchorKey: string | null;
}

interface TrackedWords {
  target: Range | Element;
  frame: Element;
  /** The boxes between the words and the frame that scroll on their own. */
  scrollers: Element[];
  /** The boxes between them that cut off what does not fit, as a list's cells do. */
  clips: Element[];
}

const REFIND_MS = 120;
/** How long words may take to be drawn: a note's text arrives a moment after its page. */
const DRAWN_WITHIN_MS = 1500;
const NOWHERE: WordPlaces = new Map();

/**
 * Where each link's words are now (ADR-0074 §3.7), kept true while the page is scrolled, resized
 * or written on. A key is missing until its words are found or have had time to be drawn, and words
 * gone for a moment keep their last place, so a sticky is never drawn somewhere it is about to leave.
 */
export function useWordPlaces(frame: Element | null, wanted: readonly PlacedEnd[]): WordPlaces {
  const [places, setPlaces] = useState<WordPlaces>(NOWHERE);
  const shown = useRef<WordPlaces>(NOWHERE);

  useEffect(() => {
    if (!frame || wanted.length === 0) return;
    let found = new Map<string, TrackedWords | null>();
    const missingSince = new Map<string, number>();
    let finding = 0;
    let waiting = 0;
    let measuring = 0;

    const measure = () => {
      measuring = 0;
      const before = shown.current;
      const now = performance.now();
      const next = new Map<string, WordPlace | "away" | null>();
      let lookAgainIn = 0;
      for (const [key, words] of found) {
        const place = words && placeOf(words);
        if (place) {
          missingSince.delete(key);
          next.set(key, place);
          continue;
        }
        const since = missingSince.get(key) ?? now;
        missingSince.set(key, since);
        const left = since + DRAWN_WITHIN_MS - now;
        if (left <= 0) {
          next.set(key, null);
          continue;
        }
        if (before.has(key)) next.set(key, before.get(key)!);
        if (before.get(key) !== null) lookAgainIn = Math.max(lookAgainIn, left);
      }
      window.clearTimeout(waiting);
      if (lookAgainIn > 0) waiting = window.setTimeout(find, Math.ceil(lookAgainIn));
      if (samePlaces(before, next)) return;
      shown.current = next;
      setPlaces(next);
    };
    const find = () => {
      window.clearTimeout(finding);
      finding = 0;
      const look = wordFinder(frame);
      found = new Map(
        wanted.map((one) => {
          const { key, passage, anchorKey } = one;
          if (!passage) {
            const shape = anchorKey === null ? null : shapeFor(frame, anchorKey);
            return [key, shape ? trackedShape(shape, frame) : null];
          }
          const words = look({ passage, anchorKey });
          return [key, words ? trackedWords(words.range, words.area) : null];
        }),
      );
      for (const dialog of openDialogs(frame)) watch(dialog);
      measure();
    };
    const measureSoon = () => {
      if (!measuring) measuring = window.requestAnimationFrame(measure);
    };
    const findSoon = (after: number) => {
      if (!finding) finding = window.setTimeout(find, after);
    };

    const edits = new MutationObserver((changes) => {
      if (changes.some((change) => !isSticky(change.target))) findSoon(REFIND_MS);
    });
    const looks = new MutationObserver((changes) => {
      if (changes.some((change) => !isSticky(change.target))) measureSoon();
    });
    const size = new ResizeObserver(measureSoon);
    const watched = new WeakSet<Element>();
    const watch = (area: Element) => {
      if (watched.has(area)) return;
      watched.add(area);
      edits.observe(area, { childList: true, subtree: true, characterData: true });
      looks.observe(area, {
        attributes: true,
        subtree: true,
        attributeFilter: ["class", "style", "hidden", "open"],
      });
      size.observe(area);
    };
    watch(frame);
    // A dialog is drawn at the end of the document, outside the page's own area.
    const dialogs = new MutationObserver(() => findSoon(REFIND_MS));
    dialogs.observe(frame.ownerDocument.body, { childList: true });
    findSoon(0);
    window.addEventListener("scroll", measureSoon, { capture: true, passive: true });
    window.addEventListener("resize", measureSoon);
    return () => {
      window.clearTimeout(finding);
      window.clearTimeout(waiting);
      window.cancelAnimationFrame(measuring);
      edits.disconnect();
      looks.disconnect();
      size.disconnect();
      dialogs.disconnect();
      window.removeEventListener("scroll", measureSoon, { capture: true });
      window.removeEventListener("resize", measureSoon);
    };
  }, [frame, wanted]);

  return places;
}

function isSticky(node: Node): boolean {
  const element = node instanceof Element ? node : node.parentElement;
  return Boolean(element?.closest("[data-testid='sticky-board']"));
}

function trackedWords(range: Range, frame: Element): TrackedWords {
  return { target: range, frame, ...boxesAround(range.startContainer.parentElement, frame) };
}

/** A shape panned out of its canvas is out of sight, not cut short as a list's words are. */
function trackedShape(shape: Element, frame: Element): TrackedWords {
  const { scrollers, clips } = boxesAround(shape.parentElement, frame);
  return { target: shape, frame, scrollers: [...scrollers, ...clips], clips: [] };
}

function boxesAround(
  from: Element | null,
  frame: Element,
): Pick<TrackedWords, "scrollers" | "clips"> {
  const scrollers: Element[] = [];
  const clips: Element[] = [];
  for (let el = from; el && el !== frame && frame.contains(el); el = el.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(el);
    const overflow = `${overflowX} ${overflowY}`;
    if (/auto|scroll/.test(overflow)) scrollers.push(el);
    else if (/hidden|clip/.test(overflow)) clips.push(el);
  }
  return { scrollers, clips };
}

function placeOf({ target, frame, scrollers, clips }: TrackedWords): WordPlace | "away" | null {
  const lines = target.getClientRects();
  const last = lines[lines.length - 1];
  if (!last || (last.width === 0 && last.height === 0)) return null;
  const end = clips.reduce(
    (seen, el) => {
      const box = el.getBoundingClientRect();
      const bottom = Math.min(seen.bottom, box.bottom);
      const right = Math.min(seen.right, box.right);
      return {
        left: Math.min(seen.left, right),
        right,
        top: Math.min(seen.top, bottom),
        bottom,
      };
    },
    { left: last.left, right: last.right, top: last.top, bottom: last.bottom },
  );
  const seen = scrollers.every((el) => {
    const box = el.getBoundingClientRect();
    return (
      end.bottom > box.top && end.top < box.bottom && end.right > box.left && end.left < box.right
    );
  });
  if (!seen) return "away";
  const corner = frameCorner(frame);
  // Under a shape's own left edge: past its right one, a note reads as the next shape's.
  const shape = target instanceof Element;
  return {
    frame,
    x: Math.round((shape ? end.left : end.right) - corner.left),
    top: Math.round((shape ? end.bottom : end.top) - corner.top),
    bottom: Math.round(end.bottom - corner.top),
  };
}

/** The corner stickies in a frame are placed from, which scrolls away with what the frame holds. */
export function frameCorner(frame: Element): { left: number; top: number; width: number } {
  const box = frame.getBoundingClientRect();
  return {
    left: box.left + frame.clientLeft - frame.scrollLeft,
    top: box.top + frame.clientTop - frame.scrollTop,
    width: frame.clientWidth,
  };
}

function samePlaces(a: WordPlaces, b: WordPlaces): boolean {
  if (a.size !== b.size) return false;
  return [...b].every(([key, next]) => {
    if (!a.has(key)) return false;
    const before = a.get(key);
    if (typeof before !== "object" || typeof next !== "object" || !before || !next)
      return before === next;
    return (
      before.frame === next.frame &&
      before.x === next.x &&
      before.top === next.top &&
      before.bottom === next.bottom
    );
  });
}
