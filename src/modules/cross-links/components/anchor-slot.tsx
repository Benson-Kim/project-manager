"use client";

import { useState } from "react";
import { crossLinks } from "@/lib/messages/admin";
import type { CrossLinkItem } from "../schemas/cross-link";
import { rowAnchorIdentity, type CrossLinkAnchorKind } from "../schemas/location";
import { crossLinkKey } from "./board-stickies";
import { useCrossLinkMenu } from "./context-menu-bridge";
import { InlineLinkNote } from "./link-note";
import { StickyMark, STICKY_MARK_TRIGGER } from "./sticky-mark";
import { splitMarks } from "./sticky-mark-model";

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
    if (ctx.rowOfLink.get(crossLinkKey(link)) !== anchorKey) return false;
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
      data-cl-entity-id={wanted.entityId ?? undefined}
      data-cl-sub-entity-id={wanted.subEntityId ?? undefined}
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
          aria-label={crossLinks.waitingMarkLabel(pending.label)}
          title={crossLinks.waitingMarkLabel(pending.label)}
          className="inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center"
        >
          <StickyMark kind="waiting" color="yellow" />
        </span>
      ) : null}
      {visible.map((mark) => (
        <InlineLinkNote
          key={`cl-${mark.link.crossLinkId}-${mark.link.side}`}
          link={mark.link}
          onChange={(change) => ctx.changeCrossLink(mark.link, change)}
          onEdit={() => ctx.openEditCrossLink(mark.link)}
          onRemove={() => ctx.openDeleteCrossLink(mark.link)}
        />
      ))}
      {!expanded && hidden.length > 0 ? (
        <button
          type="button"
          data-testid="cross-link-more-marks"
          aria-label={crossLinks.moreMarks(hidden.length)}
          title={crossLinks.moreMarks(hidden.length)}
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
