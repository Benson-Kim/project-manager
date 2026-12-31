"use client";

import { Button } from "@/components/ui/button";
import { openLicenceWindow, useDesktopLicence } from "@/lib/desktop-licence";
import { settings } from "@/lib/messages/admin";

export function LicenceSetting() {
  const licence = useDesktopLicence();
  if (!licence) return <p className="text-sm text-ink-muted">{settings.licence.unavailable}</p>;
  return (
    <div className="flex flex-col items-start gap-3">
      <p data-testid="licence-status" className="text-sm text-ink-muted">
        {licence.text}
      </p>
      {licence.help && <p className="text-sm text-ink-muted">{licence.help}</p>}
      <Button type="button" variant="secondary" onClick={openLicenceWindow}>
        {settings.licence.enter}
      </Button>
      <p className="select-text text-xs text-ink-muted">{licence.support}</p>
    </div>
  );
}
