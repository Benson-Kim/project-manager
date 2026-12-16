"use client";

import { useCallback, useEffect } from "react";
import { useVisibleInterval } from "@/lib/hooks/use-visible-interval";
import { syncMyCalendarsAction } from "../actions/connections";

const EVERY_MS = 5 * 60_000;

/** The desktop's own sync timer: once at start, then every 5 minutes while the app is open. */
export function CalendarAutoSync() {
  const run = useCallback(() => {
    syncMyCalendarsAction({}).catch(() => undefined);
  }, []);

  useEffect(() => {
    run();
  }, [run]);

  useVisibleInterval(run, EVERY_MS);
  return null;
}
