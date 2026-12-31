"use client";

import { unstable_rethrow } from "next/navigation";
import type { FormEvent, ReactNode } from "react";
import { askBeforeLeaving, LEAVE_CANCELLED } from "@/components/ui/form/unsaved-guard";
import { clearClientSessionState } from "@/lib/auth/client-storage";
import { sessionWatchState } from "@/lib/auth/session-ended";
import { logoutAction } from "@/modules/auth/actions";

const clearTabState = () => {
  clearClientSessionState();
};

/** The router signs out by way of an error of its own, which is not a failure. */
const isRedirect = (error: unknown) => {
  try {
    unstable_rethrow(error);
    return false;
  } catch {
    return true;
  }
};

// Not through the form: by the time the question is answered its menu has closed.
const signOut = () => {
  clearTabState();
  logoutAction().catch((error: unknown) => {
    if (!isRedirect(error)) window.dispatchEvent(new Event(LEAVE_CANCELLED));
  });
};

/** Holds the submit, and the clearing of the tab, until the question is answered. */
const askFirst = (event: FormEvent<HTMLFormElement>) => {
  // Someone else is signed in now: the notice asks for a reload, and signing out would end theirs.
  const switched = sessionWatchState() === "switched";
  if (!switched && !askBeforeLeaving(signOut)) return;
  event.preventDefault();
  event.stopPropagation();
};

/**
 * The one sign-out form. Clears all session-bound browser storage before the
 * sign-out action posts so the next user on this PC/tab never inherits state
 * from the previous session.
 */
export function SignOutForm({ children }: { children: ReactNode }) {
  return (
    <form action={logoutAction} onSubmitCapture={askFirst} onSubmit={clearTabState}>
      {children}
    </form>
  );
}
