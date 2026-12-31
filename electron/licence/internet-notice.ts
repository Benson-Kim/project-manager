import type { SettingsStore } from "../user-settings";
import { day } from "./licence-text";

/** Whether this Windows user has seen that activation needs the internet. Gates nothing here. */
export interface InternetNotice {
  accepted(): boolean;
  accept(): void;
}

export function internetNotice(
  settings: Pick<SettingsStore, "get" | "set">,
  now: () => number = Date.now,
): InternetNotice {
  const accepted = () => settings.get().internetNoticeAcceptedOn !== undefined;
  return {
    accepted,
    accept: () => {
      if (!accepted()) settings.set({ internetNoticeAcceptedOn: day(now()) });
    },
  };
}
