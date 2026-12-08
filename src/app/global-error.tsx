"use client";

import { messages } from "@/lib/messages";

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
          <h1 className="text-xl font-semibold text-ink">{messages.app.errorTitle}</h1>
          <p className="text-sm text-ink-muted">{messages.app.errorBody}</p>
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex min-h-10 items-center justify-center rounded-md border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-hover"
          >
            {messages.app.retry}
          </button>
        </main>
      </body>
    </html>
  );
}
