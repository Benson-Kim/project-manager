"use client";

import { useEffect, useRef } from "react";

export interface UseVisibleIntervalOptions {
  /** Disable the timer altogether without unmounting the hook. Defaults to true. */
  enabled?: boolean;
  /** Stop ticking while the tab is hidden or minimised. Defaults to true. */
  pauseWhenHidden?: boolean;
  /** Skip ticks while navigator.onLine is false. Defaults to true. */
  pauseOnOffline?: boolean;
  /** Invoke once immediately when returning to visible/online after being paused. Defaults to false. */
  runOnResume?: boolean;
}

export interface VisibleIntervalEnv {
  isVisible: () => boolean;
  isOnline: () => boolean;
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
}

/**
 * Pure visibility/connectivity polling controller backing `useVisibleInterval`.
 * Pauses ticking when hidden or offline and optionally fires once on resume.
 */
export function createVisibleIntervalController(
  callback: () => void | Promise<void>,
  intervalMs: number,
  options: UseVisibleIntervalOptions,
  env: VisibleIntervalEnv,
) {
  const {
    enabled = true,
    pauseWhenHidden = true,
    pauseOnOffline = true,
    runOnResume = false,
  } = options;
  const setTimer = env.setIntervalFn ?? setInterval;
  const clearTimer = env.clearIntervalFn ?? clearInterval;

  let timer: ReturnType<typeof setInterval> | null = null;
  let wasPaused = false;
  let disposed = false;

  const isActive = () => {
    if (!enabled || disposed || intervalMs <= 0) return false;
    if (pauseWhenHidden && !env.isVisible()) return false;
    if (pauseOnOffline && !env.isOnline()) return false;
    return true;
  };

  const stop = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };

  const start = () => {
    if (timer !== null || !isActive()) return;
    timer = setTimer(() => {
      if (!isActive()) {
        stop();
        wasPaused = true;
        return;
      }
      void callback();
    }, intervalMs);
  };

  const sync = () => {
    if (isActive()) {
      if (wasPaused && runOnResume) {
        wasPaused = false;
        void callback();
      } else {
        wasPaused = false;
      }
      start();
    } else {
      wasPaused = true;
      stop();
    }
  };

  const dispose = () => {
    disposed = true;
    stop();
  };

  return { sync, dispose, isRunning: () => timer !== null };
}

/**
 * Shared client polling hook: runs `callback` every `intervalMs`, by default only while the tab is
 * visible and online, pausing cleanly in background tabs and resuming on visibility.
 */
export function useVisibleInterval(
  callback: () => void | Promise<void>,
  intervalMs: number,
  options: UseVisibleIntervalOptions = {},
): void {
  const {
    enabled = true,
    pauseWhenHidden = true,
    pauseOnOffline = true,
    runOnResume = false,
  } = options;
  const savedCallback = useRef(callback);

  useEffect(() => {
    savedCallback.current = callback;
  });

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return;

    const controller = createVisibleIntervalController(
      () => savedCallback.current(),
      intervalMs,
      { enabled, pauseWhenHidden, pauseOnOffline, runOnResume },
      {
        isVisible: () => typeof document === "undefined" || document.visibilityState !== "hidden",
        isOnline: () => typeof navigator === "undefined" || navigator.onLine !== false,
      },
    );

    controller.sync();
    document.addEventListener("visibilitychange", controller.sync);
    window.addEventListener("online", controller.sync);
    window.addEventListener("offline", controller.sync);

    return () => {
      controller.dispose();
      document.removeEventListener("visibilitychange", controller.sync);
      window.removeEventListener("online", controller.sync);
      window.removeEventListener("offline", controller.sync);
    };
  }, [enabled, intervalMs, pauseWhenHidden, pauseOnOffline, runOnResume]);
}
