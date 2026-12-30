"use client";

import { useCallback, useRef, useTransition } from "react";

/**
 * `useTransition` for a form's saves: a second start while one is still running is ignored. Two
 * clicks in one instant both reach the handler before `pending` can disable the button, and would
 * otherwise save twice. `onUnreached` tells the person when the request itself failed; without it
 * the save handles that.
 */
export function useSingleSave(
  onUnreached?: () => void,
): [boolean, (save: () => Promise<void>) => void] {
  const [pending, startTransition] = useTransition();
  const running = useRef(false);
  const start = useCallback(
    (save: () => Promise<void>) => {
      if (running.current) return;
      running.current = true;
      startTransition(async () => {
        try {
          await save();
        } catch (error) {
          if (!onUnreached) throw error;
          onUnreached();
        } finally {
          running.current = false;
        }
      });
    },
    [onUnreached],
  );
  return [pending, start];
}
