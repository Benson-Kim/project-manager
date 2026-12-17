"use client";

import { useCallback, useEffect } from "react";
import { useVisibleInterval } from "@/lib/hooks/use-visible-interval";
import { syncMyCalendarsAction } from "../actions/connections";

const EVERY_MS = 5 * 60_000;

/**
 * The desktop's own sync timer: once at start, then every 5 minutes while the app is open, also
 * minimised or in the tray. It waits out a lost network, which would count as failed syncs, and
 * syncs once when the network is back. A sync that fails is noted on its connection.
 */
export function CalendarAutoSync() {
  const run = useCallback(() => {
    syncMyCalendarsAction({}).catch(() => {
      console.warn("[calendar-sync] the timer could not start a sync; it tries again in 5 minutes");
    });
  }, []);

  useEffect(() => {
    run();
  }, [run]);

  useVisibleInterval(run, EVERY_MS, { pauseWhenHidden: false, runOnResume: true });
  return null;
}
