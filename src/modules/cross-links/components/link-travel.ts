import type { CrossLinkItem, CrossLinkSide } from "../schemas/cross-link";

const RETURN_HOP_KEY = "pm:cross-link-return:v1";

const ARRIVAL_KEY = "pm:cross-link-arrival:v1";
/** Told to this window when a link is followed: its other end can be on the screen already shown. */
export const CROSS_LINK_FOLLOWED = "pm:cross-link-followed";
const ARRIVAL_TTL_MS = 60_000;

/**
 * Following a link: the way back is kept for the screen it lands on, and so is which link was
 * followed, so that screen can find the link's passage and open its note (ADR-0074 §3.6).
 */
export function rememberCrossLinkReturnHop(link: CrossLinkItem) {
  if (typeof window === "undefined") return;
  const { here: from, there: to } = link;
  try {
    window.sessionStorage.setItem(
      RETURN_HOP_KEY,
      JSON.stringify({
        returnHref: from.href,
        returnLabel: from.label,
        targetHref: to.href.split("#")[0],
        savedAtMs: Date.now(),
      }),
    );
    window.sessionStorage.setItem(
      ARRIVAL_KEY,
      JSON.stringify({
        crossLinkId: link.crossLinkId,
        side: link.side === "A" ? "B" : "A",
        targetPath: to.href.split("#")[0]?.split("?")[0],
        savedAtMs: Date.now(),
      }),
    );
  } catch {
    // Ignore storage issues.
  }
  window.dispatchEvent?.(new Event(CROSS_LINK_FOLLOWED));
}

export interface CrossLinkArrival {
  crossLinkId: number;
  /** The end it was followed to. */
  side: CrossLinkSide;
}

/** The link just followed to this screen, once: the next visit is an ordinary one. */
export function consumeCrossLinkArrival(currentPathname: string): CrossLinkArrival | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(ARRIVAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      crossLinkId?: unknown;
      side?: unknown;
      targetPath?: unknown;
      savedAtMs?: unknown;
    };
    if (parsed.targetPath !== currentPathname) return null;
    window.sessionStorage.removeItem(ARRIVAL_KEY);
    if (
      typeof parsed.crossLinkId !== "number" ||
      !Number.isInteger(parsed.crossLinkId) ||
      parsed.crossLinkId <= 0 ||
      (parsed.side !== "A" && parsed.side !== "B") ||
      typeof parsed.savedAtMs !== "number" ||
      Date.now() - parsed.savedAtMs > ARRIVAL_TTL_MS
    )
      return null;
    return { crossLinkId: parsed.crossLinkId, side: parsed.side };
  } catch {
    return null;
  }
}

export function consumeCrossLinkReturnHop(currentPathname: string): {
  returnHref: string;
  returnLabel: string;
} | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(RETURN_HOP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      returnHref?: unknown;
      returnLabel?: unknown;
      targetHref?: unknown;
      savedAtMs?: unknown;
    };
    if (
      typeof parsed.returnHref !== "string" ||
      !/^\/(?![/\\])[^\r\n\0]*$/.test(parsed.returnHref) ||
      typeof parsed.returnLabel !== "string" ||
      typeof parsed.savedAtMs !== "number" ||
      Date.now() - parsed.savedAtMs > 10 * 60_000
    ) {
      window.sessionStorage.removeItem(RETURN_HOP_KEY);
      return null;
    }
    if (
      typeof parsed.targetHref === "string" &&
      parsed.targetHref.split("?")[0] !== currentPathname
    ) {
      return null;
    }
    return { returnHref: parsed.returnHref, returnLabel: parsed.returnLabel };
  } catch {
    return null;
  }
}
