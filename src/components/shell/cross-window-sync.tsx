"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { onOtherWindowSaved, shouldRefreshForSave } from "@/lib/cross-window";

const SETTLE_MS = 300;

/**
 * Reloads this window's data when another window of the app saves a relevant record:
 * soon after when this window is on screen, or as soon as it comes back when hidden.
 * Ignores debounced autosaves on unrelated modules and commits on other projects.
 */
export function CrossWindowSync() {
  const router = useRouter();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      pending = false;
      router.refresh();
    };
    const onSaved = (event: Parameters<typeof shouldRefreshForSave>[0]) => {
      if (!shouldRefreshForSave(event, pathnameRef.current)) return;
      if (document.visibilityState !== "visible") {
        pending = true;
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(refresh, SETTLE_MS);
    };
    const onReturn = () => {
      if (pending && document.visibilityState === "visible") refresh();
    };
    const stop = onOtherWindowSaved(onSaved);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      clearTimeout(timer);
      stop();
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [router]);
  return null;
}
