"use client";

import { useEffect, useRef, useState } from "react";
import type { Passage } from "../schemas/passage";
import { passageRanges } from "./passage-dom";

/** The end of a passage's words on their page, measured from the corner of the stickies' frame. */
export interface WordPlace {
  x: number;
  top: number;
  bottom: number;
}

/** `away` while the words are scrolled out of sight in a box of their own; null when not found. */
export type WordPlaces = ReadonlyMap<string, WordPlace | "away" | null>;

export interface PlacedPassage {
  key: string;
  passage: Passage;
}

interface FoundWords {
  range: Range;
  /** The boxes between the words and the frame that scroll on their own. */
  scrollers: Element[];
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
export function useWordPlaces(frame: Element | null, wanted: readonly PlacedPassage[]): WordPlaces {
  const [places, setPlaces] = useState<WordPlaces>(NOWHERE);
  const shown = useRef<WordPlaces>(NOWHERE);

  useEffect(() => {
    if (!frame || wanted.length === 0) return;
    let found = new Map<string, FoundWords | null>();
    const missingSince = new Map<string, number>();
    let finding = 0;
    let waiting = 0;
    let measuring = 0;

    const measure = () => {
      measuring = 0;
      const box = frame.getBoundingClientRect();
      const before = shown.current;
      const now = performance.now();
      const next = new Map<string, WordPlace | "away" | null>();
      let lookAgainIn = 0;
      for (const [key, words] of found) {
        const place = words && placeOf(words, box);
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
      const ranges = passageRanges(
        frame,
        wanted.map((one) => one.passage),
      );
      found = new Map(
        wanted.map(({ key }, at) => {
          const range = ranges[at];
          return [key, range ? { range, scrollers: scrollersAround(range, frame) } : null];
        }),
      );
      measure();
    };
    const measureSoon = () => {
      if (!measuring) measuring = window.requestAnimationFrame(measure);
    };
    const findSoon = (after: number) => {
      if (!finding) finding = window.setTimeout(find, after);
    };

    findSoon(0);
    const edits = new MutationObserver((changes) => {
      if (changes.some((change) => !isSticky(change.target))) findSoon(REFIND_MS);
    });
    edits.observe(frame, { childList: true, subtree: true, characterData: true });
    const looks = new MutationObserver((changes) => {
      if (changes.some((change) => !isSticky(change.target))) measureSoon();
    });
    looks.observe(frame, {
      attributes: true,
      subtree: true,
      attributeFilter: ["class", "style", "hidden", "open"],
    });
    const size = new ResizeObserver(measureSoon);
    size.observe(frame);
    window.addEventListener("scroll", measureSoon, { capture: true, passive: true });
    window.addEventListener("resize", measureSoon);
    return () => {
      window.clearTimeout(finding);
      window.clearTimeout(waiting);
      window.cancelAnimationFrame(measuring);
      edits.disconnect();
      looks.disconnect();
      size.disconnect();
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

function scrollersAround(range: Range, frame: Element): Element[] {
  const around: Element[] = [];
  for (
    let el = range.startContainer.parentElement;
    el && el !== frame && frame.contains(el);
    el = el.parentElement
  ) {
    const { overflowX, overflowY } = getComputedStyle(el);
    if (/auto|scroll/.test(`${overflowX} ${overflowY}`)) around.push(el);
  }
  return around;
}

function placeOf({ range, scrollers }: FoundWords, frame: DOMRect): WordPlace | "away" | null {
  const lines = range.getClientRects();
  const end = lines[lines.length - 1];
  if (!end || (end.width === 0 && end.height === 0)) return null;
  const seen = scrollers.every((el) => {
    const box = el.getBoundingClientRect();
    return (
      end.bottom > box.top && end.top < box.bottom && end.right > box.left && end.left < box.right
    );
  });
  if (!seen) return "away";
  return {
    x: Math.round(end.right - frame.left),
    top: Math.round(end.top - frame.top),
    bottom: Math.round(end.bottom - frame.top),
  };
}

function samePlaces(a: WordPlaces, b: WordPlaces): boolean {
  if (a.size !== b.size) return false;
  return [...b].every(([key, next]) => {
    if (!a.has(key)) return false;
    const before = a.get(key);
    if (typeof before !== "object" || typeof next !== "object" || !before || !next)
      return before === next;
    return before.x === next.x && before.top === next.top && before.bottom === next.bottom;
  });
}
