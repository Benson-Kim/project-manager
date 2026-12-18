"use client";

import { buttonClass } from "@/components/ui/button-styles";
import "./globals.css";
import { app } from "@/lib/messages/common";

/**
 * Root-level fallback boundary (DSH-L5-02). Never exposes error.message,
 * error.stack, or error.digest to the browser.
 */
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-canvas font-sans text-ink antialiased">
        <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-4 px-4 py-8 text-center">
          <h1 className="text-base font-semibold text-ink">{app.errorTitle}</h1>
          <p className="text-sm text-ink-muted">{app.errorBody}</p>
          <button type="button" onClick={() => reset()} className={buttonClass("secondary")}>
            {app.retry}
          </button>
        </main>
      </body>
    </html>
  );
}
