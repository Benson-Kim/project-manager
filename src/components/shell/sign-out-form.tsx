"use client";

import type { ReactNode } from "react";
import { logoutAction } from "@/modules/auth/actions";
import { clearPendingCrossLink } from "@/modules/cross-links/components/pending-link-storage";

/**
 * The one sign-out form. The pending cross-link lives in this tab's session storage, which a
 * server action cannot reach, so the browser drops it before the sign-out is posted: the next
 * person to sign in on this tab must not see the labels the last one picked.
 */
export function SignOutForm({ children }: { children: ReactNode }) {
  return (
    <form action={logoutAction} onSubmit={() => clearPendingCrossLink()}>
      {children}
    </form>
  );
}
