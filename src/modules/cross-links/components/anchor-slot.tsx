"use client";

import Link from "next/link";
import { useState } from "react";
import { messages } from "@/lib/messages";
import type { CrossLinkItem } from "../schemas/cross-link";
import { rowAnchorIdentity, type CrossLinkAnchorKind } from "../schemas/location";
import { useCrossLinkMenu } from "./context-menu-bridge";
import { StickyMark, STICKY_MARK_TRIGGER } from "./sticky-mark";
import { splitMarks, stickyMarkName } from "./sticky-mark-model";

const RETURN_HOP_KEY = "pm:cross-link-return:v1";

const ARRIVAL_KEY = "pm:cross-link-arrival:v1";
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
        targetPath: to.href.split("#")[0]?.split("?")[0],
        savedAtMs: Date.now(),
      }),
    );
  } catch {
    // Ignore storage issues.
  }
}

/** The link just followed to this screen, once: the next visit is an ordinary one. */
export function consumeCrossLinkArrival(currentPathname: string): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(ARRIVAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      crossLinkId?: unknown;
      targetPath?: unknown;
      savedAtMs?: unknown;
    };
    if (parsed.targetPath !== currentPathname) return null;
    window.sessionStorage.removeItem(ARRIVAL_KEY);
    if (
      typeof parsed.crossLinkId !== "number" ||
      !Number.isInteger(parsed.crossLinkId) ||
      parsed.crossLinkId <= 0 ||
      typeof parsed.savedAtMs !== "number" ||
      Date.now() - parsed.savedAtMs > ARRIVAL_TTL_MS
    )
      return null;
    return parsed.crossLinkId;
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
      !parsed.returnHref.startsWith("/") ||
      parsed.returnHref.startsWith("//") ||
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

export interface AnchorSlotProps {
  anchorKind?: CrossLinkAnchorKind;
  anchorKey: string;
  entityId?: number | null;
  subEntityId?: number | null;
  className?: string;
}

/**
 * Inline badge container rendered inside mounted records, Kanban cards, WBS nodes, etc.
 * Marks [data-cl-slot-key] in the DOM so PageStickiesStrip promotes any off-page, paginated,
 * or collapsed anchors automatically instead of hiding them.
 */
export function AnchorSlot({
  anchorKind = "record",
  anchorKey,
  entityId = null,
  subEntityId = null,
  className = "",
}: AnchorSlotProps) {
  const ctx = useCrossLinkMenu();
  const [expanded, setExpanded] = useState(false);

  if (!ctx) return null;

  // A row anchor is stored the way capture stored it: on a rows-are-subentities module that
  // is the page's entity plus the row in SubEntityId, not the row as the entity.
  const wanted = ctx.location
    ? rowAnchorIdentity(
        ctx.location.moduleKey,
        anchorKind,
        entityId,
        ctx.location.entityId,
        subEntityId,
      )
    : { entityId, subEntityId };

  const matchingLinks = ctx.links.filter((link) => {
    if (link.here.anchorKey !== anchorKey) return false;
    if (wanted.entityId !== null && link.here.entityId !== wanted.entityId) return false;
    if (wanted.subEntityId !== null && link.here.subEntityId !== wanted.subEntityId) return false;
    return true;
  });

  const pending = ctx.pendingSource;
  const waitingHere =
    pending !== null &&
    ctx.location !== null &&
    pending.moduleKey === ctx.location.moduleKey &&
    pending.anchorKey === anchorKey &&
    (wanted.entityId === null || pending.entityId === wanted.entityId) &&
    (wanted.subEntityId === null || pending.subEntityId === wanted.subEntityId);

  const marks: SlotMark[] = matchingLinks.map((link): SlotMark => ({ kind: "link", link }));
  const { shown, hidden } = splitMarks(marks);
  const visible = expanded ? marks : shown;
  const empty = marks.length === 0 && !waitingHere;

  return (
    <span
      data-cl-slot-key={anchorKey}
      className={
        empty
          ? "hidden"
          : `inline-flex max-w-full flex-wrap items-center gap-1.5 print:hidden ${className}`
      }
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {waitingHere && pending ? (
        <span
          role="img"
          data-testid="cross-link-waiting-mark"
          aria-label={messages.crossLinks.waitingMarkLabel(pending.label)}
          title={messages.crossLinks.waitingMarkLabel(pending.label)}
          className="inline-flex shrink-0"
        >
          <StickyMark kind="waiting" color="yellow" />
        </span>
      ) : null}
      {visible.map((mark) => (
        <LinkMark
          key={`cl-${mark.link.crossLinkId}-${mark.link.side}`}
          link={mark.link}
          onEdit={ctx.openEditCrossLink}
        />
      ))}
      {!expanded && hidden.length > 0 ? (
        <button
          type="button"
          data-testid="cross-link-more-marks"
          aria-label={messages.crossLinks.moreMarks(hidden.length)}
          title={messages.crossLinks.moreMarks(hidden.length)}
          onClick={() => setExpanded(true)}
          className={STICKY_MARK_TRIGGER}
        >
          <StickyMark kind="more" color="gray" count={hidden.length} />
        </button>
      ) : null}
    </span>
  );
}

type SlotMark = { kind: "link"; link: CrossLinkItem };

function LinkMark({
  link,
  onEdit,
}: {
  link: CrossLinkItem;
  onEdit: (link: CrossLinkItem) => void;
}) {
  const name = stickyMarkName(
    { note: link.noteText, title: link.linkTitle, target: link.there.label },
    messages.crossLinks.linkedBadgeLabel,
  );
  return (
    <span
      data-testid={`cross-link-chip-${link.crossLinkId}`}
      className="inline-flex items-center gap-0.5"
    >
      <Link
        href={link.there.href}
        onClick={() => rememberCrossLinkReturnHop(link)}
        className={STICKY_MARK_TRIGGER}
        title={`${link.linkTitle} — ${messages.crossLinks.targetPrefix} ${link.there.label}`}
      >
        <StickyMark kind="linked" color={link.color} />
        <span className="sr-only">{name}</span>
      </Link>
      <button
        type="button"
        onClick={() => onEdit(link)}
        data-testid={`cross-link-edit-${link.crossLinkId}`}
        aria-label={`${messages.crossLinks.editAction} ${link.linkTitle}`}
        className="shrink-0 rounded px-0.5 text-[10px] leading-none text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        ···
      </button>
    </span>
  );
}
