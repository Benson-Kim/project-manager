"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { useVisibleInterval } from "@/lib/hooks/use-visible-interval";
import { localWallClock } from "@/lib/local-time";
import { auth as authMessages, errors as errorsMessages } from "@/lib/messages/common";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import { registerPushSubscriptionAction } from "../actions";
import { armAlarmSound, playAlarmChime } from "./alarm-sound";
import { askBeforeLeaving } from "@/components/ui/form/unsaved-guard";

const POLL_INTERVAL_MS = 30_000;
/** Alarms already announced in this browser session, so a reload doesn't toast and chime again. */
const ANNOUNCED_KEY = "todo-alarms-announced";
const PUSH_PUBLIC_KEY = process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY;

/** A to-do alert whose date and time have come (GET /api/due-alerts). */
export interface DueAlarm {
  todoAlertId: number;
  todoItemId: number;
  title: string;
  rowVer: number;
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const decoded = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
}

function loadAnnounced(): Set<number> {
  try {
    const raw = sessionStorage.getItem(ANNOUNCED_KEY);
    return new Set(raw ? (JSON.parse(raw) as number[]) : []);
  } catch {
    return new Set();
  }
}

function saveAnnounced(ids: Set<number>): void {
  try {
    sessionStorage.setItem(ANNOUNCED_KEY, JSON.stringify([...ids]));
  } catch {
    // Storage unavailable (private mode, blocked): announcements just repeat after a reload.
  }
}

type FetchDueResult =
  { status: "ok"; alarms: DueAlarm[] } | { status: "unauthorized" } | { status: "error" };

async function fetchDueAlarms(): Promise<FetchDueResult> {
  try {
    // The browser's wall clock: alert times are the user's local times.
    const response = await fetch(`/api/due-alerts?now=${encodeURIComponent(localWallClock())}`, {
      credentials: "include",
    });
    if (response.status === 401) return { status: "unauthorized" };
    if (!response.ok) return { status: "error" };
    return { status: "ok", alarms: (await response.json()) as DueAlarm[] };
  } catch {
    return { status: "error" };
  }
}

/** A desktop notification, when the user allowed them (same tag as Web Push: no duplicates). */
function notifyDesktop(alarm: DueAlarm, onOpen: () => void): void {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const notification = new Notification(alarm.title, {
    body: todoItemsMessages.alarmBody,
    icon: "/favicon.ico",
    tag: `todo-alert-${alarm.todoAlertId}`,
  });
  notification.onclick = () => {
    window.focus();
    onOpen();
  };
}

/** Web Push for closed-tab delivery, when configured (VAPID keys) and allowed. */
async function registerPush(): Promise<void> {
  if (!PUSH_PUBLIC_KEY || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    const subscription =
      (await registration.pushManager.getSubscription()) ||
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(PUSH_PUBLIC_KEY),
      }));
    const result = await registerPushSubscriptionAction(subscription.toJSON());
    if (!result.ok) throw new Error(result.error.message);
  } catch (error) {
    console.warn("[alerts] Web Push unavailable; the open app still polls:", error);
  }
}

/**
 * The to-do alarm
 * While the app is open it asks every 30 s which alerts are due — always, not
 * only when desktop notifications are allowed — and announces each newly due
 * alert once: a toast that stays until closed (Open goes to the to-do), a
 * chime (alarm-sound.ts), a desktop notification when allowed, and the bell's
 * due list (returned here).
 * Snoozed, dismissed or completed alerts leave the due list, so a re-armed
 * alert announces again; an alert still due after a reload stays in the bell
 * without a second toast (announced ids live in sessionStorage). Web Push, when configured, covers closed tabs.
 */
export function useAlertPoller(): DueAlarm[] {
  const router = useRouter();
  const { toast, clear } = useToast();
  const [due, setDue] = useState<DueAlarm[]>([]);
  const [authExpired, setAuthExpired] = useState(false);
  const announcedRef = useRef<Set<number> | null>(null);
  const mountedRef = useRef(true);

  const poll = useCallback(async () => {
    const result = await fetchDueAlarms();
    if (!mountedRef.current) return;
    if (result.status === "unauthorized") {
      setAuthExpired(true);
      toast({
        variant: "warning",
        persist: true,
        title: errorsMessages.UNAUTHENTICATED,
        action: {
          label: authMessages.signIn,
          onAction: () => router.push("/login?reason=expired"),
        },
      });
      return;
    }
    if (result.status !== "ok") return;
    const alarms = result.alarms;
    setDue(alarms);
    const announced = (announcedRef.current ??= loadAnnounced());
    const dueIds = new Set(alarms.map((alarm) => alarm.todoAlertId));
    for (const id of announced) if (!dueIds.has(id)) announced.delete(id);
    let fresh = false;
    for (const alarm of alarms) {
      if (announced.has(alarm.todoAlertId)) continue;
      fresh = true;
      announced.add(alarm.todoAlertId);
      const open = () => {
        const href = `/todo?id=${alarm.todoItemId}`;
        const go = () => router.push(href);
        if (!askBeforeLeaving(go, { href })) go();
      };
      toast({
        variant: "warning",
        persist: true,
        title: todoItemsMessages.alarmDue(alarm.title),
        action: { label: todoItemsMessages.openAlarm, onAction: open },
      });
      notifyDesktop(alarm, open);
    }
    saveAnnounced(announced);
    // One chime per poll that brings new alarms, not one per alarm.
    if (fresh) playAlarmChime();
  }, [router, toast]);

  useEffect(() => {
    mountedRef.current = true;
    armAlarmSound();
    const initial = setTimeout(() => {
      void poll();
    }, 0);
    void registerPush();
    return () => {
      clearTimeout(initial);
      mountedRef.current = false;
    };
  }, [poll]);

  // The signed-in shell going away is a sign-out: its alerts name this person's own work.
  useEffect(() => clear, [clear]);

  useVisibleInterval(poll, POLL_INTERVAL_MS, {
    enabled: !authExpired,
    pauseWhenHidden: false,
    // The desktop app's server is on this PC, so alarms are still answered without a network.
    pauseOnOffline: false,
  });

  return due;
}
