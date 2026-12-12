"use client";

import type { ReactNode } from "react";
import { clearClientSessionState } from "@/lib/auth/client-storage";
import { logoutAction } from "@/modules/auth/actions";

const clearTabState = () => {
  clearClientSessionState();
};

/**
 * The one sign-out form. Clears all session-bound browser storage before the
 * sign-out action posts so the next user on this PC/tab never inherits state
 * from the previous session.
 */
export function SignOutForm({ children }: { children: ReactNode }) {
  return (
    <form action={logoutAction} onSubmit={clearTabState}>
      {children}
    </form>
  );
}
