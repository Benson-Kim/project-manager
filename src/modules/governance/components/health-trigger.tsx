"use client";

import { Dialog } from "@/components/ui/dialog";

function Chevron() {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className="size-3 text-ink-muted"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M6 3l5 5-5 5" />
    </svg>
  );
}

/**
 * A status colour that can be pressed for its reasons. The button keeps its full height but takes
 * less of the line's, so a table row is no taller for holding one.
 */
export function HealthTrigger({
  pill,
  label,
  title,
  open,
  onOpen,
  onClose,
  testId,
  className = "",
  children,
}: {
  /** The colour, always with its word. */
  pill: React.ReactNode;
  /** Says the colour, whose it is and what pressing does. */
  label: string;
  title: string;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  testId: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    // A list row opens its record on a click; one here, or in the dialog, is not for the row.
    <span
      className={`inline-flex ${className}`}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-haspopup="dialog"
        aria-label={label}
        title={title}
        data-testid={testId}
        className="-my-1.5 inline-flex min-h-control cursor-pointer items-center gap-1 rounded-full border border-line bg-surface pr-2 pl-0.5 shadow-sm hover:bg-hover"
      >
        {pill}
        <Chevron />
      </button>
      <Dialog open={open} onOpenChange={(next) => (next ? onOpen() : onClose())} title={title}>
        {children}
      </Dialog>
    </span>
  );
}
