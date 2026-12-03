"use client";

import Link from "next/link";
import { useState } from "react";
import { messages } from "@/lib/messages";
import type { CrossLinkEndpointDto, CrossLinkItem } from "../schemas/cross-link";
import type { PageNoteItem } from "../schemas/page-note";
import { rowAnchorIdentity, type CrossLinkAnchorKind } from "../schemas/location";
import { useCrossLinkMenu } from "./context-menu-bridge";
import { StickyMark, STICKY_MARK_TRIGGER } from "./sticky-mark";
import { splitMarks, stickyMarkName } from "./sticky-mark-model";

const RETURN_HOP_KEY = "pm:cross-link-return:v1";

export function rememberCrossLinkReturnHop(from: CrossLinkEndpointDto, to: CrossLinkEndpointDto) {
  if (typeof window === "undefined") return;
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
  } catch {
    // Ignore storage issues.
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

  const matchingNotes = ctx.notes.filter((note) => {
    if (note.anchorKey !== anchorKey) return false;
    if (wanted.entityId !== null && note.entityId !== wanted.entityId) return false;
    if (wanted.subEntityId !== null && note.subEntityId !== wanted.subEntityId) return false;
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

  const marks: SlotMark[] = [
    ...matchingLinks.map((link): SlotMark => ({ kind: "link", link })),
    ...matchingNotes.map((note): SlotMark => ({ kind: "note", note })),
  ];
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
      {visible.map((mark) =>
        mark.kind === "link" ? (
          <LinkMark
            key={`cl-${mark.link.crossLinkId}-${mark.link.side}`}
            link={mark.link}
            onEdit={ctx.openEditCrossLink}
          />
        ) : (
          <NoteMark
            key={`pn-${mark.note.pageNoteId}`}
            note={mark.note}
            onEdit={ctx.openEditPageNote}
          />
        ),
      )}
      {!expanded && hidden.length > 0 ? (
        <button
          type="button"
          data-testid="cross-link-more-marks"
          aria-label={messages.crossLinks.moreMarks(hidden.length)}
          title={messages.crossLinks.moreMarks(hidden.length)}
          onClick={() => setExpanded(true)}
          className={STICKY_MARK_TRIGGER}
        >
          <StickyMark kind="note" color="gray" count={hidden.length} />
        </button>
      ) : null}
    </span>
  );
}

type SlotMark = { kind: "link"; link: CrossLinkItem } | { kind: "note"; note: PageNoteItem };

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
        onClick={() => rememberCrossLinkReturnHop(link.here, link.there)}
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

function NoteMark({ note, onEdit }: { note: PageNoteItem; onEdit: (note: PageNoteItem) => void }) {
  const name = stickyMarkName({ note: note.body }, messages.crossLinks.noteBadgeLabel);
  return (
    <button
      type="button"
      data-testid={`page-note-chip-${note.pageNoteId}`}
      onClick={() => onEdit(note)}
      className={STICKY_MARK_TRIGGER}
      title={note.body}
    >
      <StickyMark kind="note" color={note.color} />
      <span className="sr-only">{name}</span>
    </button>
  );
}
