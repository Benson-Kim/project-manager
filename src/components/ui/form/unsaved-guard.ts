/**
 * Pure decision logic for the unsaved-changes guard , ADR-0018 Q1):
 * `beforeunload` only covers full unloads, so client-side <Link> navigation
 * (section nav, sidebar, breadcrumb) is intercepted at the document capture
 * phase. This module decides whether a click must be intercepted; kept free of
 * DOM types so it is unit-testable in the node environment.
 */
export interface GuardClickLike {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export interface GuardAnchorLike {
  /** Absolute href as resolved by the DOM (HTMLAnchorElement.href). */
  href: string;
  target: string;
  hasAttribute(name: string): boolean;
}

/**
 * Returns the in-app href a guarded click navigates to, or null when the
 * click must not be intercepted (modified clicks, new-tab targets, downloads,
 * external origins — those either open elsewhere or hit `beforeunload` —
 * and same-page/hash-only navigation).
 */
export function guardedHref(
  event: GuardClickLike,
  anchor: GuardAnchorLike | null,
  currentUrl: string,
): string | null {
  if (!anchor || event.defaultPrevented) return null;
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return null;
  }
  if (anchor.target && anchor.target !== "_self") return null;
  if (anchor.hasAttribute("download")) return null;
  const current = new URL(currentUrl);
  const dest = new URL(anchor.href, current);
  if (dest.origin !== current.origin) return null;
  if (dest.pathname === current.pathname && dest.search === current.search) return null;
  return dest.pathname + dest.search + dest.hash;
}

/**
 * Whether a history.pushState / replaceState call leaves the page. The App
 * Router re-writes the current URL with replaceState on every commit,
 * router.refresh() included; that is not a navigation and must not ask.
 */
export function leavesPage(url: string | URL | null | undefined, currentUrl: string): boolean {
  if (url == null) return false;
  const current = new URL(currentUrl);
  const dest = new URL(String(url), current);
  return (
    dest.origin !== current.origin ||
    dest.pathname !== current.pathname ||
    dest.search !== current.search
  );
}

/** Sent when the user chose to leave: every guard stands down, so none asks again on the way. */
export const LEAVE_CONFIRMED = "leave-confirmed";
/** Sent when that leaving failed: the guards go back on. */
export const LEAVE_CANCELLED = "leave-cancelled";

/**
 * The question guards answer by preventing it. Only the first to do so hears it, so one dialog shows
 * however many parts of the page are unsaved.
 */
export function leaveEvent(go: () => void, target: EventTarget = window): Event {
  const resume = () => {
    target.dispatchEvent(new Event(LEAVE_CONFIRMED));
    go();
  };
  const event = new CustomEvent("before-navigate", { cancelable: true, detail: { resume } });
  const prevent = event.preventDefault.bind(event);
  event.preventDefault = () => {
    prevent();
    event.stopImmediatePropagation();
  };
  return event;
}

/**
 * Asks before the app itself moves to another page. True when something unsaved asked: `go` then
 * runs once the user agrees. Otherwise the caller goes on as it would have.
 */
export function askBeforeLeaving(
  go: () => void,
  {
    href,
    target = window,
    current,
  }: { href?: string; target?: EventTarget; current?: string } = {},
): boolean {
  if (href !== undefined && !leavesPage(href, current ?? window.location.href)) return false;
  const event = leaveEvent(go, target);
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

/** Asked of every guard: prevented when one is up. */
export const LEAVE_CHECK = "leave-check";

/**
 * Runs `go`, asking first when a guard is up. A form that was just saved or closed has taken its
 * guard down, so it does not ask.
 */
export function askIfGuarded(
  go: () => void,
  options: { href?: string; target?: EventTarget; current?: string } = {},
): void {
  const guarded = !(options.target ?? window).dispatchEvent(
    new Event(LEAVE_CHECK, { cancelable: true }),
  );
  if (!guarded || !askBeforeLeaving(go, options)) go();
}

/** History data for a call that only rewrites the open page's address. New each time, as it is kept. */
export const keptPage = (current?: unknown) => ({
  ...(typeof current === "object" && current !== null ? current : {}),
  keptPage: true,
});

export const asksBeforeHistory = (
  data: unknown,
  url: string | URL | null | undefined,
  currentUrl: string,
) => !(data as { keptPage?: boolean } | null)?.keptPage && leavesPage(url, currentUrl);
