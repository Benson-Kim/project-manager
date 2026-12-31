"use client";

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { governance } from "@/lib/messages/governance";
import { useVisibleInterval } from "@/lib/hooks/use-visible-interval";
import type { ProjectWork } from "@/modules/assignments/my-work";

import type { PortfolioProjectRow } from "../schemas/portfolio";
import { ProjectPanelCard } from "./project-panel-card";
import {
  TICK_MS,
  advanceClock,
  panelProjects,
  positionOf,
  stepIndex,
  swipeStep,
} from "./project-panel-model";
import {
  applyPanelHidden,
  panelChoice,
  savePanelChoice,
  subscribePanelChoice,
} from "./project-panel-state";

const M = governance.projectPanel;

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

function subscribeMotion(listener: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

const off = () => false;

const POINTER_REST_MS = 5000;

function isHeld(card: HTMLElement | null, pointerResting: boolean): boolean {
  if (!card) return false;
  if (card.contains(document.activeElement)) return true;
  if (pointerResting) return false;
  // A tap leaves :hover behind on a touch screen, which would hold the panel for good.
  return window.matchMedia("(hover: hover)").matches && card.matches(":hover");
}

const otherDialogOpen = (card: HTMLElement | null) =>
  [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].some(
    (dialog) => !dialog.contains(card),
  );

const isTextEntry = (target: EventTarget) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

function Icon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4" fill="currentColor">
      <path d={path} />
    </svg>
  );
}

const PLAY_PATH = "M4 3l9 5-9 5z";
const PAUSE_PATH = "M4 3h3v10H4zM9 3h3v10H9z";

/**
 * The open projects one at a time, worst health first. It moves only once Play is pressed, holds
 * still while it is being looked at or worked in, and says where it is only when moved by hand.
 */
export function ProjectPanel({
  rows,
  work,
}: {
  rows: readonly PortfolioProjectRow[];
  /** The reader's open work by project; null when it could not be counted. */
  work: Readonly<Record<number, ProjectWork>> | null;
}) {
  const titleId = useId();
  const bodyId = useId();
  const { announce } = useAnnouncer();
  const projects = useMemo(() => panelProjects(rows), [rows]);

  const [shown, setShown] = useState(() => ({ id: projects[0]?.ProjectId ?? null, index: 0 }));
  const index = positionOf(projects, shown);
  const row = projects[index];
  // The project is held by its id, so a refreshed page that reorders the list keeps it on show.
  if (row && (shown.id !== row.ProjectId || shown.index !== index)) {
    setShown({ id: row.ProjectId, index });
  }

  const remembered = useSyncExternalStore(subscribePanelChoice, () => panelChoice().play, off);
  const hidden = useSyncExternalStore(subscribePanelChoice, () => panelChoice().hidden, off);
  const reducedMotion = useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia(REDUCED_MOTION).matches,
    off,
  );
  /** What was pressed on this visit; until then the remembered choice stands. */
  const [asked, setAsked] = useState<boolean | null>(null);
  const many = projects.length > 1;
  const playing = many && (asked ?? (remembered && !reducedMotion));
  const [expanded, setExpanded] = useState(false);

  // For a page that never ran the pre-paint script, and for the choice made since it did.
  useEffect(() => applyPanelHidden(panelChoice().hidden), [hidden]);

  const card = useRef<HTMLDivElement>(null);
  const elapsed = useRef(0);
  const swipeFrom = useRef<{ x: number; y: number } | null>(null);
  const pointerMovedAt = useRef(0);

  const goTo = (next: number) => {
    elapsed.current = 0;
    setShown({ id: projects[next]?.ProjectId ?? null, index: next });
  };

  useVisibleInterval(
    () => {
      const tick = advanceClock(elapsed.current, {
        playing,
        // The larger view fills the screen, so a pointer left lying on it is not someone reading.
        held: isHeld(
          card.current,
          expanded && Date.now() - pointerMovedAt.current > POINTER_REST_MS,
        ),
        visible: document.visibilityState !== "hidden",
        dialogOpen: otherDialogOpen(card.current),
      });
      elapsed.current = tick.elapsed;
      if (tick.step) goTo(stepIndex(index, 1, projects.length));
    },
    TICK_MS,
    { enabled: playing && !hidden, pauseWhenHidden: false, pauseOnOffline: false },
  );

  const move = (delta: -1 | 1) => {
    if (!many) return;
    const next = stepIndex(index, delta, projects.length);
    goTo(next);
    setAsked(false);
    announce(M.announce(projects[next]!.ProjectName, next + 1, projects.length));
  };

  const togglePlay = () => {
    elapsed.current = 0;
    setAsked(!playing);
    savePanelChoice({ play: !playing });
  };

  // On the outermost element, so keys pressed anywhere in the larger dialog arrive here too.
  const stepByArrow = (event: React.KeyboardEvent) => {
    if (event.defaultPrevented || isTextEntry(event.target)) return;
    const delta = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : null;
    if (delta === null) return;
    event.preventDefault();
    move(delta);
  };

  const controls = (large: boolean) =>
    projects.length === 0 ? null : (
      <div
        className={`flex min-w-0 flex-wrap items-center gap-2 ${large ? "" : "grow panel-off:hidden"}`}
      >
        {many ? (
          <>
            <Button variant="secondary" onClick={() => move(-1)}>
              {M.previous}
            </Button>
            <Button variant="secondary" className="min-w-24" onClick={togglePlay}>
              <Icon path={playing ? PAUSE_PATH : PLAY_PATH} />
              {playing ? M.pause : M.play}
            </Button>
            <Button variant="secondary" onClick={() => move(1)}>
              {M.next}
            </Button>
            <span data-testid="panel-position" className="text-sm text-ink-muted tabular-nums">
              {M.position(index + 1, projects.length)}
            </span>
          </>
        ) : null}
        {large ? null : (
          <Button
            variant="ghost"
            className="ml-auto"
            aria-label={M.expandLabel}
            aria-haspopup="dialog"
            onClick={() => setExpanded(true)}
          >
            {M.expand}
          </Button>
        )}
      </div>
    );

  const slide = (large: boolean) =>
    projects.length === 0 ? (
      <p className="text-sm text-ink-muted">{M.empty}</p>
    ) : row && (large || !expanded) ? (
      <div
        ref={card}
        role="group"
        aria-roledescription="slide"
        aria-label={M.announce(row.ProjectName, index + 1, projects.length)}
        data-testid="panel-project"
        className={`touch-pan-y ${large ? "lg:flex lg:grow lg:flex-col" : ""}`}
        onPointerMove={() => {
          pointerMovedAt.current = Date.now();
        }}
        onPointerDown={(event) => {
          swipeFrom.current =
            event.pointerType === "touch" ? { x: event.clientX, y: event.clientY } : null;
        }}
        onPointerCancel={() => {
          swipeFrom.current = null;
        }}
        onPointerUp={(event) => {
          const from = swipeFrom.current;
          swipeFrom.current = null;
          if (!from) return;
          const delta = swipeStep(event.clientX - from.x, event.clientY - from.y);
          if (delta !== 0) move(delta);
        }}
      >
        <ProjectPanelCard
          row={row}
          work={work === null ? null : work[row.ProjectId]}
          large={large}
        />
      </div>
    ) : null;

  return (
    <div onKeyDown={stepByArrow}>
      <section
        aria-labelledby={titleId}
        aria-roledescription="carousel"
        data-testid="project-panel"
        className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3 shadow-sm print:hidden"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={titleId} className="mr-2 text-heading font-semibold text-ink">
            {M.title}
          </h3>
          {controls(false)}
          <Button
            variant="ghost"
            className="ml-auto"
            aria-expanded={!hidden}
            aria-controls={bodyId}
            data-testid="panel-toggle"
            onClick={() => savePanelChoice({ hidden: !hidden })}
          >
            <span aria-hidden="true" className="panel-off:hidden">
              {M.hide}
            </span>
            <span className="sr-only panel-off:hidden">{M.hideLabel}</span>
            <span aria-hidden="true" className="hidden panel-off:inline">
              {M.show}
            </span>
            <span className="sr-only hidden panel-off:inline">{M.showLabel}</span>
          </Button>
        </div>
        <div id={bodyId} className="panel-off:hidden">
          {slide(false)}
        </div>
      </section>
      <Dialog full open={expanded} onOpenChange={setExpanded} title={M.title}>
        <div
          data-testid="panel-body"
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-pad"
        >
          {controls(true)}
          {slide(true)}
        </div>
      </Dialog>
    </div>
  );
}
