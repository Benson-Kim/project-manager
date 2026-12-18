"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import { isToastInteraction } from "./toast";
import { useCallback, useInsertionEffect, useRef } from "react";
import { actions as actionsMessages } from "@/lib/messages/common";
import { Button } from "./button";
import type { ButtonSize } from "./button-styles";

/**
 * The ONE overlay engine : Radix Dialog. Two skins —
 * <Dialog> (centred, small content like confirmations) and <Sheet>
 * (bottom sheet < md / right side panel >= md, for record detail/edit,
 * ADR-0010). Focus trapping, Esc and overlay click come from Radix; focus
 * return to the opener is handled here (useReturnFocusToOpener) because the
 * wrappers are controlled and have no Radix Trigger. Modules compose these;
 * they never import Radix directly.
 */
interface OverlayProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** One-sentence consequence/description; rendered under the title. */
  description?: string;
  children?: React.ReactNode;
}

function Overlay() {
  return (
    <RadixDialog.Overlay className="fixed inset-0 z-(--z-dialog) bg-black/50 transition-opacity duration-(--duration-base)" />
  );
}

/**
 * Focus return for CONTROLLED overlays (STANDARDS §8): Radix only restores
 * focus to its own <Dialog.Trigger>, which these wrappers do not use (openers
 * are arbitrary buttons, list rows, URL state). Note the opener as the overlay opens and put
 * focus back on it on close.
 */
function useReturnFocusToOpener(open: boolean) {
  const openerRef = useRef<HTMLElement | null>(null);

  // Before anything inside is there: a field or button with autoFocus takes the focus as it is
  // added, earlier than Radix's onOpenAutoFocus or any layout effect could look.
  useInsertionEffect(() => {
    if (!open) return;
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [open]);

  const onCloseAutoFocus = useCallback((event: Event) => {
    // preventDefault stops Radix focusing its (absent) Trigger.
    event.preventDefault();
    openerRef.current?.focus();
    openerRef.current = null;
  }, []);

  return { onCloseAutoFocus };
}

/**
 * Closing or using a toast (e.g. a due to-do alarm) must not dismiss an open sheet or dialog, nor
 * must using a sticky note drawn in it: React sees that note as part of the page behind.
 */
function keepOpenForGuests(event: CustomEvent<{ originalEvent: Event }>) {
  const { target } = event.detail.originalEvent;
  const onSticky =
    target instanceof Element &&
    target.closest("[role='dialog'] [data-testid='sticky-board']") !== null;
  if (onSticky || isToastInteraction(event)) event.preventDefault();
}

function CloseButton({ inspector = false }: { inspector?: boolean }) {
  return (
    <RadixDialog.Close
      aria-label={actionsMessages.close}
      className={
        inspector
          ? "absolute top-1/2 right-4 flex size-mini -translate-y-1/2 items-center justify-center rounded-lg text-ink-muted hover:bg-hover"
          : "absolute top-1/2 right-2 flex size-mini -translate-y-1/2 items-center justify-center rounded-md text-ink-muted hover:bg-hover"
      }
    >
      <svg viewBox="0 0 16 16" className="size-4" fill="none" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    </RadixDialog.Close>
  );
}

/** The title bar: a subtle band with a line under it, the close button at its right. */
function Header({
  title,
  badge,
  description,
  className,
  inspector = false,
}: Pick<OverlayProps, "title" | "description"> & {
  badge?: React.ReactNode;
  className: string;
  inspector?: boolean;
}) {
  return (
    <div
      data-sticky-area-skip=""
      className={`relative flex items-center border-b border-line bg-surface-raised py-2.5 pr-12 pl-pad ${className}`}
    >
      <div className="flex min-w-0 flex-col">
        <RadixDialog.Title className="truncate text-heading font-semibold text-ink">
          {title}
        </RadixDialog.Title>
        {description ? (
          <RadixDialog.Description className="mt-1 text-sm text-ink-muted">
            {description}
          </RadixDialog.Description>
        ) : null}
      </div>
      {badge ? <div className="ml-2 flex shrink-0">{badge}</div> : null}
      <CloseButton inspector={inspector} />
    </div>
  );
}

/** A dialog's buttons at its bottom right: Cancel when `onCancel` is given, then the action. */
export function DialogActions({
  onCancel,
  size,
  children,
}: {
  onCancel?: () => void;
  /** Keeps Cancel the same size as the actions beside it in a dialog that runs small. */
  size?: ButtonSize;
  children: React.ReactNode;
}) {
  return (
    <div className="mt-3 flex flex-wrap justify-end gap-2">
      {onCancel ? (
        <Button type="button" variant="secondary" size={size} onClick={onCancel}>
          {actionsMessages.cancel}
        </Button>
      ) : null}
      {children}
    </div>
  );
}

/** `wide`: 720px, room for a small grid; default is 480px. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  badge,
  wide = false,
  tall = false,
  full = false,
  onEscapeKeyDown,
}: OverlayProps & {
  /** Escape inside the dialog; call preventDefault to keep it open (to back out a step first). */
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  /** Beside the title, e.g. a state in a <Badge>. */
  badge?: React.ReactNode;
  wide?: boolean;
  /** 880 px wide and the same height whatever it shows, its body filling it (a long grid). */
  tall?: boolean;
  /** Nearly the whole window, its body filling what the title bar leaves (an editor). */
  full?: boolean;
}) {
  const focusReturn = useReturnFocusToOpener(open);
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <Overlay />
        <RadixDialog.Content
          {...focusReturn}
          onInteractOutside={keepOpenForGuests}
          onEscapeKeyDown={onEscapeKeyDown}
          aria-describedby={description ? undefined : undefined}
          className={`fixed top-1/2 left-1/2 z-(--z-dialog) w-[calc(100vw-2rem)] ${full ? "flex h-[calc(100dvh-2rem)] max-w-[1400px] flex-col" : tall ? "flex h-[min(720px,calc(100dvh-2rem))] max-w-[880px] flex-col" : wide ? "max-w-[720px]" : "max-w-[480px]"} -translate-x-1/2 -translate-y-1/2 rounded-lg border border-line bg-surface shadow-xl`}
        >
          <Header title={title} badge={badge} description={description} className="rounded-t-lg" />
          {children ? (
            <div
              className={
                full || tall
                  ? "flex min-h-0 flex-1 flex-col"
                  : "max-h-[calc(100dvh-9rem)] overflow-y-auto p-pad"
              }
            >
              {children}
            </div>
          ) : null}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/**
 * A non-modal panel at a fixed spot on the page, e.g. under a datasheet cell
 * (ADR-0023): no overlay, the page stays usable. Esc calls onEscape; a click
 * or focus outside calls onOutside with what was touched (Access commits a
 * cell when you leave it). Focus returns to the opener unless it left the
 * panel for something else on the page.
 */
export function AnchoredPanel({
  open,
  title,
  style,
  onEscape,
  onOutside,
  testId,
  bare = false,
  children,
}: {
  open: boolean;
  /** Accessible name (visually hidden). */
  title: string;
  /** Fixed position and size in viewport px. */
  style: React.CSSProperties;
  onEscape: () => void;
  onOutside: (target: Node | null) => void;
  testId?: string;
  /** No frame of its own, for content that brings one, such as a sticky note. */
  bare?: boolean;
  children: React.ReactNode;
}) {
  const openerRef = useRef<HTMLElement | null>(null);
  const leftRef = useRef(false);
  return (
    <RadixDialog.Root open={open} modal={false}>
      <RadixDialog.Portal>
        <RadixDialog.Content
          aria-describedby={undefined}
          data-testid={testId}
          style={style}
          onOpenAutoFocus={() => {
            openerRef.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
            leftRef.current = false;
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!leftRef.current) openerRef.current?.focus();
            openerRef.current = null;
          }}
          onFocus={() => {
            leftRef.current = false;
          }}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            onEscape();
          }}
          onInteractOutside={(event) => {
            event.preventDefault();
            if (isToastInteraction(event)) return;
            leftRef.current = true;
            onOutside(event.detail.originalEvent.target as Node | null);
          }}
          className={`fixed z-(--z-dialog) flex flex-col overflow-y-auto ${
            bare ? "rounded-xl" : "gap-3 rounded-lg border border-line bg-surface p-3 shadow-xl"
          }`}
        >
          <RadixDialog.Title className="sr-only">{title}</RadixDialog.Title>
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  wide = false,
  inspector = false,
}: OverlayProps & {
  /** 640 px instead of 480 px from md up, for a sheet that carries a panel beside its form. */
  wide?: boolean;
  /** 500 px right inspector used by work-item/detail drawers (prototype parity). */
  inspector?: boolean;
}) {
  const focusReturn = useReturnFocusToOpener(open);
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <Overlay />
        <RadixDialog.Content
          {...focusReturn}
          onInteractOutside={keepOpenForGuests}
          data-sheet={inspector ? "inspector" : wide ? "wide" : "narrow"}
          className={`fixed inset-x-0 bottom-0 z-(--z-dialog) max-h-[85dvh] overflow-y-auto rounded-t-lg border-t border-line bg-surface shadow-xl md:inset-x-auto md:inset-y-0 md:right-0 md:max-h-none md:max-w-full md:rounded-none md:border-t-0 md:border-l ${
            inspector
              ? "p-0 pb-[env(safe-area-inset-bottom)] md:flex md:w-1/3 md:max-w-none md:flex-col md:overflow-hidden"
              : wide
                ? "p-pad pb-[calc(env(safe-area-inset-bottom)+1rem)] md:w-[640px]"
                : "p-pad pb-[calc(env(safe-area-inset-bottom)+1rem)] md:w-[480px]"
          }`}
        >
          <Header
            title={title}
            description={description}
            inspector={inspector}
            className={
              inspector
                ? "h-shell shrink-0 rounded-t-lg px-4 py-0 md:rounded-none"
                : "-mx-pad -mt-pad mb-3 rounded-t-lg md:rounded-none"
            }
          />
          <div className={inspector ? "min-h-0 flex-1 md:flex md:flex-col" : undefined}>
            {children}
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
