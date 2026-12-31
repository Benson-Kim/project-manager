"use client";

import { useEffect } from "react";

/**
 * Asks before a reload or a closed window while `dirty`. For an edit that saves itself on the way
 * to another page, so it needs none of the in-app guard.
 */
export function useUnloadWarning(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}
