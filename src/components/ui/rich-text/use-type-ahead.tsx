"use client";

import { useCallback, useRef, useState } from "react";

/** What was typed before the editor loaded, and whether it should take focus. */
export type TypedAhead = { text: string; focus: boolean };

/**
 * Catches what is typed while the editor's chunk is still loading. `box` goes first in the
 * editor's panel and takes focus; the editor calls `take` once it is there.
 */
export function useTypeAhead() {
  const boxRef = useRef<HTMLTextAreaElement | null>(null);
  // Focus moved on from the box, so the editor must not pull it back.
  const leftRef = useRef(false);
  const [waiting, setWaiting] = useState(true);

  const attach = useCallback((box: HTMLTextAreaElement | null) => {
    boxRef.current = box;
    if (!box) return;
    leftRef.current = false;
    // A frame later: a dialog notes what had focus, and focuses its first control, as it opens.
    requestAnimationFrame(() => box.isConnected && box.focus());
  }, []);

  const take = useCallback((): TypedAhead => {
    const typed = { text: boxRef.current?.value ?? "", focus: !leftRef.current };
    setWaiting(false);
    return typed;
  }, []);

  const restart = useCallback(() => setWaiting(true), []);

  const box = (label: string) =>
    waiting ? (
      <textarea
        ref={attach}
        aria-label={label}
        className="sr-only"
        onBlur={() => {
          leftRef.current = true;
        }}
      />
    ) : null;

  return { waiting, take, restart, box };
}
