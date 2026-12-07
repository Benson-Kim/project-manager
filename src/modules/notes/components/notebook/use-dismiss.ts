"use client";

import { useEffect } from "react";

/**
 * A panel that gives way: a click anywhere else, or Escape, puts it away. The panel itself stops
 * the click from travelling, so only what lands outside it counts as "elsewhere".
 */
export function useDismiss(open: boolean, onDismiss: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDismiss();
    };
    window.addEventListener("click", onDismiss);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", onDismiss);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onDismiss]);
}
