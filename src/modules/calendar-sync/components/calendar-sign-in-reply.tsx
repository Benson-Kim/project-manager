"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { CALENDAR_SIGN_IN_EVENT, readConnectOutcome } from "../connect-outcome";
import { connectNotice } from "./sync-notice";

/**
 * The desktop app finishes a calendar sign-in while the person stays on their page, so an open form
 * is kept. Says how it went and reloads the page's data.
 */
export function CalendarSignInReply() {
  const router = useRouter();
  const { toast } = useToast();

  useEffect(() => {
    const onReply = (event: Event) => {
      const notice = connectNotice(readConnectOutcome((event as CustomEvent).detail));
      if (!notice) return;
      event.preventDefault();
      toast({ variant: notice.tone, title: notice.text });
      router.refresh();
      notifySaved();
    };
    window.addEventListener(CALENDAR_SIGN_IN_EVENT, onReply);
    return () => window.removeEventListener(CALENDAR_SIGN_IN_EVENT, onReply);
  }, [router, toast]);

  return null;
}
