"use client";

import { useEffect } from "react";

/** Registers the PWA service worker (public/sw.js). */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if ("desktop" in window && (window as Window & { desktop?: unknown }).desktop) return;
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register("/sw.js").catch((err) => {
        console.warn("SW registration failed:", err);
      });
    }
  }, []);
  return null;
}
