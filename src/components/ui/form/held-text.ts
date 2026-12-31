import { useEffect, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let holders = 0;

function changed(): void {
  for (const listener of listeners) listener();
}

export function holdText(): () => void {
  let held = true;
  holders++;
  changed();
  return () => {
    if (!held) return;
    held = false;
    holders--;
    changed();
  };
}

export const anyHeldText = (): boolean => holders > 0;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useHeldText(held: boolean): void {
  useEffect(() => (held ? holdText() : undefined), [held]);
}

export function useAnyHeldText(): boolean {
  return useSyncExternalStore(subscribe, anyHeldText, () => false);
}
