import Link from "next/link";
import { LaserPointer } from "@/components/shell/laser-pointer";
import { errors } from "@/lib/messages/common";

/**
 * The row above a print page: the way back, then what the page offers. Print pages have no menu
 * and the desktop app has no Back button, so without this link the reader cannot leave.
 */
export function PrintPageBar({
  backHref,
  backLabel,
  backTestId,
  sticky = false,
  children,
}: {
  backHref: string;
  backLabel: string;
  backTestId?: string;
  /** Keeps the row in view on a long document. */
  sticky?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 print:hidden ${
        sticky ? "sticky top-0 z-10 mb-4 border-b border-line bg-surface py-2" : ""
      }`}
    >
      <Link
        href={backHref}
        data-testid={backTestId}
        className="inline-flex min-h-control items-center text-sm font-medium text-accent"
      >
        {backLabel}
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <LaserPointer />
        {children}
      </div>
    </div>
  );
}

/** A print page asked for too often: the reason, and the way back. */
export function PrintPageBusy({ backHref, backLabel }: { backHref: string; backLabel: string }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
      <PrintPageBar backHref={backHref} backLabel={backLabel} />
      <p className="py-8 text-center text-sm text-ink-muted">{errors.RATE_LIMITED}</p>
    </main>
  );
}
