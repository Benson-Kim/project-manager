"use client";

import { useEffect, useState } from "react";
import {
  checkSession,
  noteUserSwitched,
  useSessionWatchState,
  watchFetch,
} from "@/lib/auth/session-ended";
import { errors } from "@/lib/messages/common";

export function SignInLink() {
  return (
    <a
      href="/login"
      target="_blank"
      rel="noopener"
      className="inline-flex min-h-control items-center font-medium text-accent hover:underline"
    >
      {errors.signInNewTab}
    </a>
  );
}

export function SessionWatch({ userId }: { userId: number }) {
  const state = useSessionWatchState();
  const [owner] = useState(userId);

  useEffect(() => watchFetch(owner), [owner]);

  useEffect(() => {
    if (userId !== owner) noteUserSwitched();
  }, [userId, owner]);

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "visible") void checkSession(owner);
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [owner]);

  if (state !== "ended" && state !== "switched") return null;

  return (
    <div
      role="alert"
      className="fixed inset-x-0 top-0 z-(--z-toast) bg-warning-soft p-2 text-center text-sm font-medium text-ink print:hidden [body:has([role=dialog]_[data-session-ended])_&]:hidden"
    >
      {state === "ended" ? (
        <>
          <span>{errors.sessionEnded}</span> <SignInLink />
        </>
      ) : (
        errors.userSwitched
      )}
    </div>
  );
}
