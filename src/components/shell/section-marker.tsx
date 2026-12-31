import { sectionMarkers as M } from "@/lib/messages/projects";
import type { GroupMarkerState, PageMarkerState } from "./section-markers";

const PAGE_STATES = ["empty", "new", "changed", "seen"] as const;
const GROUP_STATES = ["empty", "new", "seen"] as const;

const COLOUR: Record<PageMarkerState, string> = {
  empty: "text-ink-muted",
  new: "text-warning",
  changed: "text-warning",
  seen: "text-success",
};

/**
 * The shape after a menu name: ring = empty, dot = something to look at, tick = looked at. Its slot
 * is there before the counts arrive, so nothing moves when they do.
 */
export function SectionMarker({
  state,
  onPrimary = false,
}: {
  state: PageMarkerState | GroupMarkerState | null;
  onPrimary?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      data-marker={state ?? undefined}
      className={`ml-1.5 inline-flex size-2.5 shrink-0 items-center justify-center ${
        state === null ? "" : onPrimary ? "text-on-primary" : COLOUR[state]
      }`}
    >
      {state === null ? null : (
        <svg viewBox="0 0 10 10" className="size-2.5" fill="none" stroke="currentColor">
          {state === "empty" ? <circle cx="5" cy="5" r="3.25" strokeWidth="1.5" /> : null}
          {state === "new" || state === "changed" ? (
            <circle cx="5" cy="5" r="4" fill="currentColor" stroke="none" />
          ) : null}
          {state === "seen" ? (
            <path d="m1.5 5.5 2.5 2.5 4.5-6" strokeWidth="1.75" strokeLinecap="round" />
          ) : null}
        </svg>
      )}
    </span>
  );
}

const KEY_STATES = ["empty", "new", "seen"] as const;

/**
 * What the shapes mean, at the foot of an opened menu. Screen readers already hear each link's
 * state, so this is for the eye only. It takes the menu's width and wraps rather than widening it.
 */
export function MarkerKey() {
  return (
    <div
      aria-hidden="true"
      data-testid="marker-key"
      className="flex w-0 min-w-full flex-wrap gap-x-3 border-t border-line px-3 py-1.5 text-xs text-ink-muted"
    >
      {KEY_STATES.map((state) => (
        <span key={state} className="inline-flex items-center">
          {M.key[state]}
          <SectionMarker state={state} />
        </span>
      ))}
    </div>
  );
}

export const markerDescriptionId = (
  base: string,
  kind: "page" | "group",
  state: PageMarkerState | GroupMarkerState,
) => `${base}-${kind}-${state}`;

/**
 * The words behind the shapes, referenced by aria-describedby: hidden so they are read once, after
 * the link or button, and never become part of its name.
 */
export function MarkerDescriptions({ base }: { base: string }) {
  return (
    <div hidden>
      {PAGE_STATES.map((state) => (
        <span key={state} id={markerDescriptionId(base, "page", state)}>
          {M.page[state]}
        </span>
      ))}
      {GROUP_STATES.map((state) => (
        <span key={state} id={markerDescriptionId(base, "group", state)}>
          {M.group[state]}
        </span>
      ))}
    </div>
  );
}
