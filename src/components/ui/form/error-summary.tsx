"use client";

import { useEffect, useRef } from "react";
import { sessionMessage, useSessionWatchState } from "@/lib/auth/session-ended";
import { errors as errorsMessages } from "@/lib/messages/common";
import { SignInLink } from "../session-ended";
import { focusFirstInvalid } from "./focus-first-invalid";

/**
 * Server-failure summary ): appears above the form and takes focus so
 * keyboard and screen-reader users land on the explanation.
 */
export function ErrorSummary({
  message,
  title = errorsMessages.summaryTitle,
}: {
  message: string | null;
  title?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const state = useSessionWatchState();
  let shown = message && sessionMessage(message, state === "ended");
  if (message && sessionMessage(message, true) !== message) {
    if (state === "back") shown = errorsMessages.signedInAgain;
    if (state === "switched") shown = errorsMessages.userSwitched;
  }

  useEffect(() => {
    if (!message) return;
    const scope = ref.current?.closest("form, [role=dialog]") ?? ref.current?.parentElement;
    if (!focusFirstInvalid(scope)) ref.current?.focus();
  }, [message]);

  if (!message) return null;

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      data-session-ended={shown === errorsMessages.sessionEnded || undefined}
      aria-live="assertive"
      className="rounded-md border border-danger bg-danger-soft p-3 text-sm text-ink"
    >
      <p className="font-medium">{title}</p>
      {shown !== title && <p className="mt-1">{shown}</p>}
      {shown === errorsMessages.sessionEnded && <SignInLink />}
    </div>
  );
}
