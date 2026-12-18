"use client";

import { memo } from "react";
import { TONES } from "@/components/ui/tones";
import type { OverridableModule, OverrideVerb } from "@/lib/auth/rbac";
import { projects as projectsMessages } from "@/lib/messages/projects";
import { SECTION_LABELS, VERB_LABELS, type CellAction, type CellState } from "./permission-matrix";

const P = projectsMessages.permissions;

const MARKS = {
  allow: "M3.5 8.5l3 3 6-6.5",
  deny: "M4.5 4.5l7 7M11.5 4.5l-7 7",
  none: "M5 8h6",
  lock: "M4 7.5h8v5.5H4zM5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2",
} as const;

export function Mark({
  of,
  className = "size-3.5",
}: {
  of: keyof typeof MARKS;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={of === "lock" ? 1.4 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={MARKS[of]} />
    </svg>
  );
}

/** The state in words, for the cell's name: never the colour or the mark alone. */
function stateText({ locked, override, allowed }: CellState): string {
  if (locked) return P.state.locked;
  if (override) return P.state[override];
  return allowed ? P.state.defaultYes : P.state.defaultNo;
}

const SEGMENT_IN_USE: Record<CellAction, string> = {
  default: "border-transparent bg-surface text-ink shadow-sm",
  allow: TONES.green.badge,
  deny: TONES.red.badge,
};

function Segment({
  action,
  inUse,
  hint,
  children,
}: {
  action: CellAction;
  inUse: boolean;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={hint}
      aria-pressed={inUse}
      data-hint={hint}
      data-set={action}
      className={`flex h-6 cursor-pointer items-center justify-center rounded border text-xs font-medium ${
        inUse
          ? SEGMENT_IN_USE[action]
          : "border-transparent text-ink-muted transition-colors duration-fast hover:bg-surface hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

/**
 * One section's View, Add, Edit or Delete. At rest: a tick or a dash for the level's default, a
 * pill where the person differs, a lock while View is denied. Under the mouse or the keyboard
 * focus ✕ / Auto / ✓ fade in and take
 * the same space, so nothing moves. The grid handles every press (permission-grid.tsx).
 */
export const PermissionCell = memo(function PermissionCell({
  module,
  verb,
  allowed,
  byDefault,
  override,
  locked,
  nav,
  current,
}: CellState & {
  module: OverridableModule;
  verb: OverrideVerb;
  /** What the grid knows this cell by. */
  nav: string;
  /** The grid's one Tab stop. */
  current: boolean;
}) {
  const state = stateText({ allowed, byDefault, override, locked });
  return (
    <div
      role="gridcell"
      tabIndex={current ? 0 : -1}
      aria-label={P.cellState(P.cell(VERB_LABELS[verb], SECTION_LABELS[module]), state)}
      aria-haspopup="menu"
      data-nav={nav}
      data-hint={locked ? P.needsView : undefined}
      className="group/cell relative flex cursor-pointer items-center justify-center self-stretch rounded-sm outline-offset-[-2px]"
    >
      <span
        className={`flex items-center justify-center ${
          locked
            ? "text-ink-faint"
            : "text-ink-muted transition-opacity duration-fast sm:group-hover/cell:opacity-0 sm:group-focus-visible/cell:opacity-0"
        }`}
      >
        {locked ? <Mark of="lock" /> : override ? <Pill override={override} /> : null}
        {locked || override ? null : <Mark of={allowed ? "allow" : "none"} />}
      </span>
      {locked ? null : (
        <span className="invisible absolute inset-x-1 top-1/2 hidden -translate-y-1/2 grid-cols-[1.5rem_1fr_1.5rem] gap-px rounded-md border border-line bg-surface-sunken p-px opacity-0 transition-[opacity,visibility] duration-fast sm:grid sm:group-hover/cell:visible sm:group-hover/cell:opacity-100 sm:group-focus-visible/cell:visible sm:group-focus-visible/cell:opacity-100">
          <Segment action="deny" inUse={override === "deny"} hint={P.deny}>
            <Mark of="deny" className="size-3" />
          </Segment>
          <Segment action="default" inUse={override === null} hint={P.toDefault(byDefault)}>
            {P.auto}
          </Segment>
          <Segment action="allow" inUse={override === "allow"} hint={P.allow}>
            <Mark of="allow" className="size-3" />
          </Segment>
        </span>
      )}
    </div>
  );
});

/** Allow or Deny in its colour; on a phone its mark alone, for want of room. */
function Pill({ override }: { override: "allow" | "deny" }) {
  return (
    <span
      className={`inline-flex items-center justify-center gap-1.5 rounded-full border text-xs font-medium max-sm:size-6 sm:px-2 sm:py-px ${
        TONES[override === "allow" ? "green" : "red"].badge
      }`}
    >
      <Mark of={override} className="size-3.5 sm:hidden" />
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current max-sm:hidden" />
      <span className="max-sm:hidden">{P[override]}</span>
    </span>
  );
}
