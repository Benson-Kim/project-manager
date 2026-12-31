"use client";

import { useEffect, useRef } from "react";

/**
 * Where the focus goes after a render, or null to leave it. `target` is what the last action asked
 * for; it takes the focus only while nothing else has it. Without one, a focused control that was
 * removed hands the focus to `root`.
 */
export function nextFocus<T>({
  target,
  root,
  active,
  body,
  held,
}: {
  target: T | null;
  root: T;
  active: unknown;
  body: unknown;
  held: { isConnected: boolean } | null;
}): T | null {
  const lost = !active || active === body;
  if (target) return lost || active === root ? target : null;
  return lost && held && !held.isConnected ? root : null;
}

/** Keeps the keyboard inside a panel whose controls are replaced or disappear. */
export function useKeptFocus() {
  const rootRef = useRef<HTMLDivElement>(null);
  const held = useRef<Element | null>(null);
  const wanted = useRef<string | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const target = wanted.current
      ? root.querySelector<HTMLElement>(`[data-focus="${wanted.current}"]`)
      : null;
    nextFocus<HTMLElement>({
      target,
      root,
      active: document.activeElement,
      body: document.body,
      held: held.current,
    })?.focus();
    if (target) wanted.current = null;
  });

  return {
    rootRef,
    onFocus: (event: { target: Element }) => {
      held.current = event.target;
    },
    /** The control named by `data-focus`, as soon as it is on the page. */
    focusNext: (name: string) => {
      wanted.current = name;
    },
  };
}
