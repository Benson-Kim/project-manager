"use client";

import { openLicenceWindow, useDesktopLicence } from "@/lib/desktop-licence";

/** Days left in the trial or in a subscription that has not renewed, or what the licence needs; opens the licence window. */
export function LicenceBadge() {
  const licence = useDesktopLicence();
  if (!licence?.badge) return null;
  return (
    <button
      type="button"
      data-testid="licence-badge"
      title={licence.text}
      aria-label={licence.badgeName ?? undefined}
      onClick={openLicenceWindow}
      className="inline-flex min-h-control items-center whitespace-nowrap rounded-md bg-accent-soft px-2 text-xs font-medium text-accent-strong"
    >
      {licence.badge}
    </button>
  );
}
