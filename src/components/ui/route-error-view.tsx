"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui/button-styles";
import { ErrorState } from "@/components/ui/states";
import { app as appMessages } from "@/lib/messages/common";

/**
 * Reusable route error boundary view. Never exposes error.message,
 * error.stack, or error.digest to the browser. Standalone routes wrap this
 * view in their own outer `<main>` landmark.
 */
export function RouteErrorView({
  reset,
  standalone = false,
  actionHref = "/",
  actionLabel = appMessages.goHome,
}: {
  reset: () => void;
  /** Center vertically across the viewport when rendered outside AppShell. */
  standalone?: boolean;
  actionHref?: string;
  actionLabel?: string;
}) {
  return (
    <div
      className={
        standalone
          ? "mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center gap-4 px-4 py-8"
          : "mx-auto flex w-full max-w-md flex-col items-center gap-4 px-4 py-12"
      }
    >
      <ErrorState title={appMessages.errorTitle} onRetry={() => reset()} />
      <p className="text-center text-sm text-ink-muted">{appMessages.errorBody}</p>
      <Link href={actionHref} className={buttonClass("secondary")}>
        {actionLabel}
      </Link>
    </div>
  );
}
