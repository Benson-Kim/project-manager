"use client";

import type { ReactNode } from "react";
import { logoutAction } from "@/modules/auth/actions";
import { clearPendingCrossLink } from "@/modules/cross-links/components/pending-link-storage";
import { clearCanvasHistories } from "@/modules/requirements/canvas/history-store";

const clearTabState = () => {
  clearPendingCrossLink();
  clearCanvasHistories();
};

/**
 * The one sign-out form. The pending cross-link and the canvas undo histories live in this tab's
 * session storage, which a server action cannot reach, so the browser drops them before the
 * sign-out is posted: the next person to sign in on this tab must not see what the last one
 * picked or did.
 */
export function SignOutForm({ children }: { children: ReactNode }) {
  return (
    <form action={logoutAction} onSubmit={clearTabState}>
      {children}
    </form>
  );
}
