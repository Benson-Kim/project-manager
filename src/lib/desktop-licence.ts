"use client";

import { useCallback, useEffect, useState } from "react";
import { useVisibleInterval } from "./hooks/use-visible-interval";

export interface LicenceSummary {
  text: string;
  /** Short text for the header; null when there is nothing to count down or act on. */
  badge: string | null;
  badgeName: string | null;
  help: string | null;
  support: string;
}

interface DesktopLicenceBridge {
  licenceSummary?: () => Promise<LicenceSummary | null>;
  openLicence?: () => Promise<void>;
  onLicenceChanged?: (listener: () => void) => () => void;
}

const REFRESH_EVERY = 10 * 60 * 1000;

const bridge = () => (window as Window & { desktop?: DesktopLicenceBridge }).desktop;

export function openLicenceWindow(): void {
  void bridge()
    ?.openLicence?.()
    .catch(() => undefined);
}

/** The desktop app's licence; null in a browser and in a build that does not check one. */
export function useDesktopLicence(): LicenceSummary | null {
  const [summary, setSummary] = useState<LicenceSummary | null>(null);
  const refresh = useCallback(async () => {
    const next = await bridge()
      ?.licenceSummary?.()
      .catch(() => undefined);
    if (next !== undefined) setSummary(next);
  }, []);
  useVisibleInterval(refresh, REFRESH_EVERY, { pauseOnOffline: false, runOnResume: true });
  useEffect(() => {
    void Promise.resolve().then(refresh);
    return bridge()?.onLicenceChanged?.(() => void refresh());
  }, [refresh]);
  return summary;
}
