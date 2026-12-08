"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui/button-styles";
import { ErrorState } from "@/components/ui/states";
import { messages } from "@/lib/messages";

/**
 * App segment error boundary (DSH-L5-02). Never exposes error.message,
 * error.stack, or error.digest to the browser.
 */
export default function AppSegmentError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-4 py-12">
      <ErrorState title={messages.app.errorTitle} onRetry={() => reset()} />
      <p className="text-center text-sm text-ink-muted">{messages.app.errorBody}</p>
      <Link href="/" className={buttonClass("secondary")}>
        {messages.app.goHome}
      </Link>
    </div>
  );
}
