"use client";

const PENDING_CROSS_LINK_CHANNEL = "pm-pending-cross-link";

const SESSION_EXACT_KEYS = [
  "pm:pending-cross-link:v1",
  "pm:cross-link-return:v1",
  "todo-alarms-announced",
  "pm.quickCalculator",
] as const;

const LOCAL_EXACT_KEYS = ["pm.quickCalculator", "pm:lastActivity"] as const;
const PREFIXES = ["pm:canvas-history:", "wbs-collapsed:", "wbs-chart:"] as const;

function clearMatchingKeys(
  storage: Storage,
  exact: readonly string[],
  prefixes: readonly string[],
) {
  for (const key of exact) {
    try {
      storage.removeItem(key);
    } catch {
      // Storage blocked: proceed clearing remaining keys.
    }
  }
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && prefixes.some((prefix) => key.startsWith(prefix))) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) storage.removeItem(key);
  } catch {
    // Storage blocked: ignore.
  }
}

function broadcastPendingCrossLinkClear(): void {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(PENDING_CROSS_LINK_CHANNEL);
    try {
      channel.postMessage({ type: "clear" });
    } finally {
      channel.close();
    }
  } catch {
    // BroadcastChannel unavailable or closed.
  }
}

/**
 * Clears all session-bound client storage on explicit sign-out, idle sign-out,
 * and on arrival at /login so a subsequent user on a shared PC never inherits
 * pending cross-links, canvas undo stacks, calculator state, alarm flags,
 * activity timestamps, or WBS diagram collapse/layout state (DSH-L2-05).
 */
export function clearClientSessionState(): void {
  broadcastPendingCrossLinkClear();
  if (typeof window === "undefined") return;
  try {
    clearMatchingKeys(window.sessionStorage, SESSION_EXACT_KEYS, PREFIXES);
  } catch {
    // Storage unavailable.
  }
  try {
    clearMatchingKeys(window.localStorage, LOCAL_EXACT_KEYS, PREFIXES);
  } catch {
    // Storage unavailable.
  }
}
