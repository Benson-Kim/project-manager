"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui/button-styles";
import { ErrorState } from "@/components/ui/states";
import { app, nav } from "@/lib/messages/common";

/**
 * Project workspace error boundary (ARCH-06). Keeps errors inside the project
 * nav chrome and never leaks error.message, stack, or digest to the browser.
 */
export default function ProjectWorkspaceError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-4 py-12">
      <ErrorState title={app.errorTitle} onRetry={() => reset()} />
      <p className="text-center text-sm text-ink-muted">{app.errorBody}</p>
      <Link href="/projects" className={buttonClass("secondary")}>
        {nav.projects}
      </Link>
    </div>
  );
}
