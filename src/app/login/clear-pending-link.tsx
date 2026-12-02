"use client";

import { useEffect } from "react";
import { clearPendingCrossLink } from "@/modules/cross-links/components/pending-link-storage";

/**
 * A signed-in visitor never reaches the login page, so whatever this tab still holds from the
 * last session (it ended by expiry, a revoked session or a closed window) goes before the next
 * person signs in.
 */
export function ClearPendingLink() {
  useEffect(() => {
    clearPendingCrossLink();
  }, []);
  return null;
}
