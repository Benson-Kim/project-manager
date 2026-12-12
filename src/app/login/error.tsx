"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui/button-styles";
import { ErrorState } from "@/components/ui/states";
import { messages } from "@/lib/messages";

/**
 * Login route error boundary (DSH-L5-02). Never exposes error.message,
 * error.stack, or error.digest to the browser.
 */
export default function LoginError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-4 px-4 py-8">
      <ErrorState title={messages.app.errorTitle} onRetry={() => reset()} />
      <p className="text-center text-sm text-ink-muted">{messages.app.errorBody}</p>
      <Link href="/login" className={buttonClass("secondary")}>
        {messages.auth.signIn}
      </Link>
    </main>
  );
}
