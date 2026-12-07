"use client";

import Link from "next/link";
import { messages } from "@/lib/messages";

/**
 * The way back. Following a cross-link leaves the page it came from behind, so the screen it
 * arrives on offers one hop back until it is dismissed. Everything else a screen carries — its
 * notes and its links — is a sticky on the page itself, where it was put.
 */
export function ArrivalReturn({
  arrivalReturn,
  onDismiss,
}: {
  arrivalReturn: { returnHref: string; returnLabel: string } | null;
  onDismiss: () => void;
}) {
  if (!arrivalReturn) return null;

  return (
    <div
      data-testid="cross-link-arrival-return"
      className="mb-3 inline-flex items-center gap-1.5 self-start rounded-full border border-focus/40 bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-accent-strong print:hidden"
    >
      <Link
        href={arrivalReturn.returnHref}
        data-testid="cross-link-return-link"
        className="hover:underline"
      >
        ← {messages.crossLinks.returnToPair(arrivalReturn.returnLabel)}
      </Link>
      <button
        type="button"
        aria-label={messages.actions.close}
        onClick={onDismiss}
        className="rounded-full px-1 text-[11px] hover:bg-hover"
      >
        ×
      </button>
    </div>
  );
}
