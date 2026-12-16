"use client";

import { useEffect, useRef } from "react";
import { errors as errorsMessages } from "@/lib/messages/common";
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
      aria-live="assertive"
      className="rounded-md border border-danger bg-danger-soft p-3 text-sm text-ink"
    >
      <p className="font-medium">{title}</p>
      {message !== title && <p className="mt-1">{message}</p>}
    </div>
  );
}
