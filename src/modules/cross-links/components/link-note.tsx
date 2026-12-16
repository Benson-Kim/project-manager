"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { GoToIcon } from "@/components/ui/action-icons";
import { panelPosition, type PanelPosition } from "@/components/ui/data-view/datasheet";
import { AnchoredPanel } from "@/components/ui/dialog";
import { StickyNote } from "@/components/ui/sticky-note";
import { crossLinks } from "@/lib/messages/admin";
import { sticky } from "@/lib/messages/notes";
import { STICKY_NOTE_WIDTH } from "@/lib/sticky/palette";
import type { CrossLinkItem } from "../schemas/cross-link";
import { MAX_LINK_NOTE_LEN, type StickyColor } from "../schemas/location";
import { rememberCrossLinkReturnHop } from "./link-travel";
import { StickyMark, STICKY_MARK_TRIGGER } from "./sticky-mark";
import { stickyMarkName } from "./sticky-mark-model";

const NOTE_SIZE = { minWidth: STICKY_NOTE_WIDTH, minBelow: 200 };

/** Where a link's note leads: the other end, which is the only way off the page, and editing. */
export function LinkNoteFooter({
  link,
  testIdPrefix,
  onFollow,
  onEdit,
}: {
  link: CrossLinkItem;
  testIdPrefix: string;
  onFollow?: () => void;
  onEdit: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-1 text-[11px] font-medium">
      <Link
        href={link.there.href}
        onClick={() => {
          rememberCrossLinkReturnHop(link);
          onFollow?.();
        }}
        data-testid={`${testIdPrefix}-jump-${link.crossLinkId}`}
        className="min-w-0 truncate underline-offset-2 hover:underline"
      >
        <GoToIcon className="me-1 inline size-3 shrink-0" />
        {crossLinks.targetPrefix}: {link.there.label}
        {link.there.passage ? (
          <span
            data-testid={`${testIdPrefix}-passage-${link.crossLinkId}`}
            className="block truncate font-normal italic opacity-80"
          >
            “{link.there.passage.exact}”
          </span>
        ) : null}
      </Link>
      <button
        type="button"
        onClick={onEdit}
        data-testid={`${testIdPrefix}-edit-${link.crossLinkId}`}
        className="nb-plain-focus shrink-0 opacity-70 hover:opacity-100"
      >
        {crossLinks.editAction}
      </button>
    </div>
  );
}

/**
 * A link's note beside the record it is on: folded to a small note, and opened in place by
 * pressing it. It is drawn over the page, so a table's scroller or a lane cannot cut it off.
 */
export function InlineLinkNote({
  link,
  onChange,
  onEdit,
  onRemove,
}: {
  link: CrossLinkItem;
  onChange: (change: { noteText?: string | null; color?: StickyColor }) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const mark = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<PanelPosition | null>(null);
  const name = stickyMarkName(
    { note: link.noteText, title: link.linkTitle, target: link.there.label },
    crossLinks.linkedBadgeLabel,
  );

  const open = () => {
    const rect = mark.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition(
      panelPosition(rect, { width: window.innerWidth, height: window.innerHeight }, NOTE_SIZE),
    );
  };

  // The words are kept when the writing stops, and a note taken off the page never says it did.
  const close = () => {
    const writing = document.activeElement;
    if (writing instanceof HTMLElement && panel.current?.contains(writing)) writing.blur();
    setPosition(null);
  };

  return (
    <span data-testid={`cross-link-chip-${link.crossLinkId}`} className="inline-flex shrink-0">
      <button
        ref={mark}
        type="button"
        aria-expanded={position !== null}
        title={`${link.linkTitle} — ${crossLinks.targetPrefix} ${link.there.label}`}
        data-testid={`cross-link-mark-${link.crossLinkId}`}
        onClick={() => (position ? close() : open())}
        className={`${STICKY_MARK_TRIGGER} size-6 items-center justify-center`}
      >
        <StickyMark kind="note" color={link.color} />
        <span className="sr-only">{sticky.show(name)}</span>
      </button>
      {position ? (
        <AnchoredPanel
          open
          bare
          title={name}
          style={{ ...position }}
          testId={`cross-link-note-${link.crossLinkId}`}
          onEscape={close}
          onOutside={(target) => {
            if (target && mark.current?.contains(target)) return;
            close();
          }}
        >
          <div
            ref={panel}
            // What is pressed here is the note's, not the card's or the row's it belongs to.
            onKeyDown={(event) => {
              if (!event.ctrlKey && !event.metaKey) event.stopPropagation();
            }}
            onDragStart={(event) => event.stopPropagation()}
          >
            <StickyNote
              text={link.noteText ?? ""}
              color={link.color}
              maxLength={MAX_LINK_NOTE_LEN}
              placeholder={crossLinks.linkNotePlaceholder}
              heading={link.linkTitle}
              footer={
                <LinkNoteFooter
                  link={link}
                  testIdPrefix="cross-link"
                  onFollow={close}
                  onEdit={() => {
                    close();
                    onEdit();
                  }}
                />
              }
              onColor={(color) => onChange({ color })}
              onText={(text) => {
                const written = text === "" ? null : text;
                if (written !== link.noteText) onChange({ noteText: written });
              }}
              onRemove={() => {
                close();
                onRemove();
              }}
              onHide={close}
            />
          </div>
        </AnchoredPanel>
      ) : null}
    </span>
  );
}
