"use client";

import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useAnnouncer } from "@/components/ui/announcer";
import { useAskingRouter } from "@/components/ui/form/use-asking-router";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action";
import { errors, feedback } from "@/lib/messages/common";
import { notifySaved } from "@/lib/cross-window";

/**
 * One outcome rule for every financials form (ADR-0029): success toasts,
 * announces and refreshes the page's sheet; an expired session goes to sign-in;
 * failures keep the form open with the server's field errors and message, and
 * CONFLICT offers Reload.
 */
export function useFinancialAction() {
  const router = useRouter();
  const asking = useAskingRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const [pending, startTransition] = useTransition();
  const [summary, setSummary] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [conflict, setConflict] = useState(false);

  const reset = useCallback(() => {
    setSummary(null);
    setFieldErrors({});
    setConflict(false);
  }, []);

  const run = useCallback(
    <T>(
      call: () => Promise<ActionResult<T>>,
      {
        success = feedback.saved,
        onSuccess,
      }: { success?: string | ((data: T) => string); onSuccess?: (data: T) => void } = {},
    ) => {
      reset();
      startTransition(async () => {
        try {
          const result = await call();
          if (result.ok) {
            const title = typeof success === "function" ? success(result.data) : success;
            toast({ variant: "success", title });
            announce(title);
            onSuccess?.(result.data);
            router.refresh();
            notifySaved();
            return;
          }
          if (result.error.code === "UNAUTHENTICATED") {
            setSummary(errors.sessionEnded);
            asking.push("/login?reason=expired");
            return;
          }
          setFieldErrors(result.error.fieldErrors ?? {});
          setSummary(result.error.message);
          setConflict(result.error.code === "CONFLICT");
        } catch {
          setSummary(errors.INTERNAL);
        }
      });
    },
    [announce, asking, reset, router, toast],
  );

  const reload = useCallback(() => {
    reset();
    router.refresh();
  }, [reset, router]);

  return {
    run,
    pending,
    summary,
    fieldErrors,
    conflict,
    reset,
    reload,
    setSummary,
    setFieldErrors,
  };
}
