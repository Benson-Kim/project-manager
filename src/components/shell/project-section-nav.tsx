"use client";

import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useId, useMemo, useReducer, useRef, useState } from "react";
import { Chevron } from "@/components/ui/chevron";
import { projects as projectsMessages, sectionMarkers } from "@/lib/messages/projects";
import {
  isCurrentSection,
  isGroupActive,
  projectSectionGroupsFor,
  sectionHref,
  sectionLinkHref,
  sectionRuns,
  visibleSectionGroups,
  type ProjectSection,
  type ProjectSectionGroup,
} from "./project-sections";
import {
  MarkerDescriptions,
  MarkerKey,
  SectionMarker,
  markerDescriptionId,
} from "./section-marker";
import { groupMarkerState, type PageMarkerState } from "./section-markers";
import { useSectionMarkers } from "./use-section-markers";

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const pillClass = (active: boolean, open: boolean) =>
  [
    "relative inline-flex min-h-control items-center gap-1 rounded-md",
    "px-2.5 text-sm font-medium whitespace-nowrap",
    "transition-colors duration-(--duration-fast) select-none cursor-pointer",
    active || open
      ? "bg-primary text-on-primary shadow-sm shadow-primary/25 hover:bg-primary-hover"
      : "text-ink-muted hover:text-ink hover:bg-hover",
  ].join(" ");

const linkClass = (current: boolean, nested: boolean) =>
  [
    "flex min-h-control items-center pr-3 text-sm whitespace-nowrap",
    nested ? "pl-6" : "pl-3",
    "first:rounded-t-lg last:rounded-b-lg",
    "transition-colors duration-(--duration-fast)",
    current
      ? "text-accent font-semibold bg-accent-soft"
      : "text-ink-muted hover:text-ink hover:bg-hover",
  ].join(" ");

// ---------------------------------------------------------------------------
// Markers
// ---------------------------------------------------------------------------

interface Markers {
  /** Base id of the hidden descriptions. */
  base: string;
  stateOf: (segment: string) => PageMarkerState | null;
}

function pageProps(markers: Markers | null, section: ProjectSection) {
  const state = markers?.stateOf(section.segment) ?? null;
  return {
    state,
    describedBy: markers && state ? markerDescriptionId(markers.base, "page", state) : undefined,
  };
}

// ---------------------------------------------------------------------------
// Group trigger button
// ---------------------------------------------------------------------------

function GroupTrigger({
  group,
  projectId,
  pathname,
  open,
  panelId,
  triggerRef,
  onToggle,
  onClose,
  markers,
}: {
  markers: Markers | null;
  group: ProjectSectionGroup;
  projectId: number;
  pathname: string;
  open: boolean;
  panelId: string;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
  onClose: () => void;
}) {
  const active = isGroupActive(pathname, projectId, group);

  if (group.sections.length === 0) return null;

  // A group with one section renders as a plain link — a disclosure holding a
  // single link would open a panel to say what the pill already says. onClose is
  // called so any other open disclosure collapses on navigation. The panels
  // below skip these groups for the same reason.
  const only = group.sections.length === 1 ? group.sections[0] : undefined;
  if (only) {
    const section = only;
    const current = isCurrentSection(pathname, projectId, section);
    const { state, describedBy } = pageProps(markers, section);
    return (
      <li className="shrink-0">
        <Link
          href={sectionHref(projectId, section)}
          aria-current={current ? "page" : undefined}
          aria-describedby={describedBy}
          data-help={state ? sectionMarkers.page[state] : undefined}
          className={pillClass(current, false)}
          onClick={onClose}
        >
          {section.label}
          {markers ? <SectionMarker state={state} onPrimary={current} /> : null}
        </Link>
      </li>
    );
  }

  const summary = groupMarkerState(
    group.sections.flatMap((section) => markers?.stateOf(section.segment) ?? []),
  );

  return (
    <li className="shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-describedby={
          markers && summary ? markerDescriptionId(markers.base, "group", summary) : undefined
        }
        title={summary ? sectionMarkers.group[summary] : undefined}
        onClick={onToggle}
        className={pillClass(active, open)}
      >
        {group.label}
        {markers ? <SectionMarker state={summary} onPrimary={active || open} /> : null}
        <Chevron open={open} />
      </button>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Reducer for open/close state per group key
// ---------------------------------------------------------------------------

type OpenState = Record<string, boolean>;
type OpenAction = { type: "toggle"; key: string } | { type: "close" };

function openReducer(state: OpenState, action: OpenAction): OpenState {
  switch (action.type) {
    case "toggle":
      return { [action.key]: !state[action.key] };
    case "close":
      return {};
  }
}

// ---------------------------------------------------------------------------
// Main nav component
// ---------------------------------------------------------------------------

export const PANEL_VIEWPORT_MARGIN = 8;
export const DEFAULT_PANEL_WIDTH = 176;

/**
 * Clamp a portal dropdown's document `left` coordinate so the panel stays inside
 * the visible viewport with consistent horizontal margin (e.g. 360px viewports).
 */
export function clampPanelLeft(
  triggerLeft: number,
  panelWidth: number,
  viewportWidth: number,
  scrollX = 0,
  margin = PANEL_VIEWPORT_MARGIN,
): number {
  const effectiveWidth = Math.min(panelWidth, Math.max(0, viewportWidth - margin * 2));
  const maxViewportLeft = Math.max(margin, viewportWidth - effectiveWidth - margin);
  const clampedViewportLeft = Math.max(margin, Math.min(triggerLeft, maxViewportLeft));
  return clampedViewportLeft + scrollX;
}

/**
 * Project section navigation (ADR-0019, ADR-0065): the client's six group
 * disclosure buttons (Strategy & Financials / Requirements & Deliverables /
 * Execution / Governance / Workspace / Communication), each toggling a dropdown
 * panel of section links; the Financials views sit in a labelled sub-list. A
 * group of one section is a pill link instead of a disclosure. Every panel starts closed (the
 * active group's pill stays highlighted) and a route change closes any open
 * panel.
 *
 * ARIA disclosure pattern: buttons are aria-expanded, panels are role="group".
 *
 * Overflow note: panels are rendered via ReactDOM.createPortal directly into
 * document.body, bypassing every ancestor overflow/stacking context. The panel
 * position is computed from the trigger button's getBoundingClientRect() and
 * accounts for window scroll, so it always aligns under its trigger regardless
 * of the nav's position in the layout tree.
 */
export function ProjectSectionNav({
  projectId,
  governanceMode,
  allowedSections,
  userId,
  showMarkers = false,
}: {
  userId?: number;
  showMarkers?: boolean;
  projectId: number;
  governanceMode: string;
  allowedSections?: Readonly<Record<string, boolean>>;
}) {
  const groups = useMemo(
    () => visibleSectionGroups(allowedSections, projectSectionGroupsFor(governanceMode)),
    [allowedSections, governanceMode],
  );
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const financialId = pathname.includes("/financials/") ? searchParams.get("f") : null;
  const navRef = useRef<HTMLElement>(null);
  const markerBase = useId();
  const markersOn = showMarkers && userId !== undefined;
  const openSegment =
    groups
      .flatMap((group) => group.sections)
      .find((section) => isCurrentSection(pathname, projectId, section))?.segment ?? null;
  const stateOf = useSectionMarkers({
    projectId,
    userId: userId ?? 0,
    enabled: markersOn,
    openSegment,
  });
  const markers: Markers | null = markersOn ? { base: markerBase, stateOf } : null;

  // One ref per group so we can read the trigger's viewport position.
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  // One ref per rendered portal panel so we can measure its width and clamp cleanly.
  const panelRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const [openState, dispatch] = useReducer(openReducer, {});

  // Track the pixel position of each open trigger so the portal panel can
  // position itself correctly. Updated whenever openState changes.
  const [panelPositions, setPanelPositions] = useState<
    Record<string, { top: number; left: number }>
  >({});

  useEffect(() => {
    let frame: number | null = null;
    const updatePositions = () => {
      frame = null;
      const positions: Record<string, { top: number; left: number }> = {};
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
      let needsMeasure = false;
      for (const group of groups) {
        if (openState[group.key]) {
          const el = triggerRefs.current[group.key];
          if (el) {
            const rect = el.getBoundingClientRect();
            const panelEl = panelRefs.current[group.key];
            if (!panelEl && group.sections.length > 1) needsMeasure = true;
            const panelWidth = panelEl?.offsetWidth || DEFAULT_PANEL_WIDTH;
            positions[group.key] = {
              top: rect.bottom + window.scrollY,
              left: clampPanelLeft(rect.left, panelWidth, viewportWidth, window.scrollX),
            };
          }
        }
      }
      setPanelPositions((prev) => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(positions);
        if (
          prevKeys.length === nextKeys.length &&
          nextKeys.every(
            (key) =>
              prev[key]?.top === positions[key]?.top && prev[key]?.left === positions[key]?.left,
          )
        ) {
          return prev;
        }
        return positions;
      });
      if (needsMeasure && frame === null) {
        frame = window.requestAnimationFrame(updatePositions);
      }
    };
    const scheduleUpdate = () => {
      if (frame === null) frame = window.requestAnimationFrame(updatePositions);
    };

    scheduleUpdate();
    window.addEventListener("scroll", scheduleUpdate, true);
    window.addEventListener("resize", scheduleUpdate);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", scheduleUpdate, true);
      window.removeEventListener("resize", scheduleUpdate);
    };
  }, [openState, groups]);

  // Close any open panel on every route change (review #4162765957).
  useEffect(() => {
    dispatch({ type: "close" });
  }, [pathname, projectId]);

  // Close all panels on outside click. The panels are portalled to <body>, so
  // they are not inside navRef: a press on a panel link must not count as
  // "outside", or the panel unmounts before the click lands and nothing navigates.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (navRef.current?.contains(target) || target?.closest?.("[data-section-panel]")) return;
      dispatch({ type: "close" });
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  return (
    <nav
      ref={navRef}
      aria-label={projectsMessages.sectionsNav}
      data-testid="project-section-nav"
      className="relative -mx-pad border-b border-line"
    >
      <ul className="flex gap-1 overflow-x-auto px-4 pt-1.5 pb-1">
        {groups.map((group) => (
          <GroupTrigger
            key={group.key}
            group={group}
            projectId={projectId}
            pathname={pathname}
            open={!!openState[group.key]}
            panelId={`section-group-${group.key}`}
            triggerRef={{
              get current() {
                return triggerRefs.current[group.key] ?? null;
              },
              set current(el: HTMLButtonElement | null) {
                triggerRefs.current[group.key] = el;
              },
            }}
            onToggle={() => dispatch({ type: "toggle", key: group.key })}
            onClose={() => dispatch({ type: "close" })}
            markers={markers}
          />
        ))}
      </ul>
      {markers ? <MarkerDescriptions base={markers.base} /> : null}

      {/* Panels are portalled to <body> so they are never clipped by any
          ancestor overflow or stacking context. Position is computed from the
          trigger's getBoundingClientRect() + window scroll. */}
      {groups.map((group) => {
        if (!openState[group.key]) return null;
        if (group.sections.length <= 1) return null;

        const panelId = `section-group-${group.key}`;
        const pos = panelPositions[group.key];
        // Positions are measured in an effect, so this also keeps the server
        // render away from document.body (SSR had no document → client fallback).
        if (!pos) return null;

        return createPortal(
          <div
            key={group.key}
            ref={(el) => {
              panelRefs.current[group.key] = el;
            }}
            id={panelId}
            data-section-panel
            role="group"
            aria-label={group.label}
            style={{ position: "absolute", top: pos.top + 4, left: pos.left }}
            className="z-(--z-dropdown) min-w-44 max-w-[calc(100vw-1rem)] overflow-x-auto rounded-lg border border-line bg-surface shadow-lg"
          >
            {sectionRuns(group.sections).map((run) => {
              const links = run.sections.map((section) => {
                const current = isCurrentSection(pathname, projectId, section);
                const { state, describedBy } = pageProps(markers, section);
                return (
                  <Link
                    key={section.segment}
                    href={sectionLinkHref(projectId, section, financialId)}
                    aria-current={current ? "page" : undefined}
                    aria-describedby={describedBy}
                    className={linkClass(current, !!run.subgroup)}
                    onClick={() => dispatch({ type: "close" })}
                  >
                    {section.label}
                    {markers ? <SectionMarker state={state} /> : null}
                  </Link>
                );
              });
              if (!run.subgroup) return links;
              const labelId = `${panelId}-${run.sections[0]!.segment.replace(/\W/g, "-")}`;
              return (
                <div
                  key={labelId}
                  role="group"
                  aria-labelledby={labelId}
                  className="border-t border-line first:border-t-0"
                >
                  <p
                    id={labelId}
                    className="px-3 pt-2 pb-0.5 text-xs font-semibold tracking-wide text-ink-muted uppercase"
                  >
                    {run.subgroup}
                  </p>
                  {links}
                </div>
              );
            })}
            {group.sections.some((section) => markers?.stateOf(section.segment)) ? (
              <MarkerKey />
            ) : null}
          </div>,
          document.body,
        );
      })}
    </nav>
  );
}
