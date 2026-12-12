"use client";

import { useEffect } from "react";
import { clearClientSessionState } from "@/lib/auth/client-storage";

/**
 * A signed-in visitor never reaches the login page, so whatever this browser/tab
 * still holds from the last session (expiry, revocation, or closed window) is
 * cleared before the next person signs in.
 */
export function ClearPendingLink() {
  useEffect(() => {
    clearClientSessionState();
  }, []);
  return null;
}
