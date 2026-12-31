"use client";

import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { desktopAdmin } from "@/lib/messages/common";

interface AdminRecoveryBridge {
  recoverAdminPassword?: () => Promise<void>;
}

const bridge = () => (window as Window & { desktop?: AdminRecoveryBridge }).desktop;
const never = () => () => undefined;

/** Desktop app only: the app itself asks, gets Windows approval and shows the new password. */
export function AdminPasswordHelp() {
  const available = useSyncExternalStore(
    never,
    () => Boolean(bridge()?.recoverAdminPassword),
    () => false,
  );
  if (!available) return null;
  return (
    <Button
      variant="ghost"
      onClick={() =>
        void bridge()
          ?.recoverAdminPassword?.()
          .catch(() => undefined)
      }
    >
      {desktopAdmin.lost}
    </Button>
  );
}
