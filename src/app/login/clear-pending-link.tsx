"use client";

import { useEffect } from "react";
import { clearPendingCrossLink } from "@/modules/cross-links/components/pending-link-storage";
import { clearCanvasHistories } from "@/modules/requirements/canvas/history-store";

/**
 * A signed-in visitor never reaches the login page, so whatever this tab still holds from the
 * last session (it ended by expiry, a revoked session or a closed window) goes before the next
 * person signs in.
 */
export function ClearPendingLink() {
  useEffect(() => {
    clearPendingCrossLink();
    clearCanvasHistories();
  }, []);
  return null;
}
