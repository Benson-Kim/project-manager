"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { feedback } from "@/lib/messages/common";
import { useAnyHeldText } from "./held-text";
import { useUnsavedChangesGuard } from "./use-unsaved-changes-guard";

/** Asks before the page is left while `active`: for what cannot be saved on the way out. */
export function LeaveQuestion({ active }: { active: boolean }) {
  const { markDirty } = useUnsavedChangesGuard(active);
  const pathname = usePathname();
  const search = useSearchParams();
  // After "Discard" a filter or sort can leave the text on screen: from then on it is guarded again.
  useEffect(() => {
    if (active) markDirty();
  }, [active, pathname, search, markDirty]);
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

/** The one question for every cell still holding refused text. */
export function HeldTextQuestion() {
  return <LeaveQuestion active={useAnyHeldText()} />;
}
