"use client";

import { useEffect } from "react";
import { syncMyCalendarsAction } from "../actions/connections";

const EVERY_MS = 5 * 60_000;

/** The desktop's own sync timer: once at start, then every 5 minutes while the app is open. A sync that fails is noted on its connection. */
export function CalendarAutoSync() {
  useEffect(() => {
    const run = () => {
      syncMyCalendarsAction({}).catch(() => {
        console.warn(
          "[calendar-sync] the timer could not start a sync; it tries again in 5 minutes",
        );
      });
    };
    run();
    const timer = window.setInterval(run, EVERY_MS);
    return () => window.clearInterval(timer);
  }, []);
  return null;
}
