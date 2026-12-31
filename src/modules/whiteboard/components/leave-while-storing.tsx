"use client";

import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { feedback } from "@/lib/messages/common";

/**
 * Asks before the page is left while a picture is still to be stored. Unlike a drawn shape, it
 * cannot be saved on the way out.
 */
export function LeaveWhileStoring({ active }: { active: boolean }) {
  useUnsavedChangesGuard(active);
  const [leave, setLeave] = useState<{ resume?: () => void } | null>(null);

  useEffect(() => {
    if (!active) return;
    const ask = (event: Event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      setLeave((event as CustomEvent<{ resume?: () => void } | null>).detail ?? {});
    };
    window.addEventListener("before-navigate", ask);
    return () => window.removeEventListener("before-navigate", ask);
  }, [active]);

  return (
    <ConfirmDialog
      open={leave !== null}
      onOpenChange={(open) => {
        if (!open) setLeave(null);
      }}
      title={feedback.unsavedChangesTitle}
      body={feedback.unsavedChangesBody}
      confirmLabel={feedback.discard}
      onConfirm={() => {
        setLeave(null);
        leave?.resume?.();
      }}
    />
  );
}
