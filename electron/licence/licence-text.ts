import type { LicenceKind, LicenceStatus } from "./policy";

export interface LicenceView {
  ok: true;
  status: LicenceStatus;
  kind: LicenceKind | null;
  expiresAt: number | null;
  updatesUntil: number | null;
  now: number;
  allowance?: { usedMs: number; limitMs: number } | null;
  canBuy?: boolean;
}

export interface LicenceSummary {
  text: string;
  badge: string | null;
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const OFFLINE = "Couldn't reach the licence service. Check the connection and try again.";
const BAD_CODE = "That code didn't work.";

const REASONS: Record<string, string> = {
  offline: OFFLINE,
  failed: "That didn't work. Try again in a moment.",
  invalid: BAD_CODE,
  invalid_input: BAD_CODE,
  invalid_code: BAD_CODE,
  rate_limited: "Too many tries. Wait a few minutes.",
  too_soon: "Wait a moment, then try again.",
  unlicensed: "Activate the app first.",
  already_licensed: "This PC already has a licence.",
  unknown_licence: "The licence service does not recognise this licence. Contact support.",
};

export function reasonText(reason: string): string {
  return REASONS[reason] ?? "Something went wrong.";
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10);

export function updateNotIncludedText(version: string, updatesUntil: number): string {
  return `Modulus ${version} is not included with your licence, which covers updates released until ${day(updatesUntil)}.`;
}

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
const daysLeft = (expiresAt: number, now: number) =>
  Math.max(1, Math.ceil((expiresAt - now) / DAY));
const hoursLeft = ({ usedMs, limitMs }: { usedMs: number; limitMs: number }) =>
  Math.max(1, Math.ceil((limitMs - usedMs) / HOUR));

/** The hours of use take over from the days once less than a working day of them is left. */
const LOW_HOURS = 8;

/** A subscription's end date is 7 days past the paid period, so under 6 left means a renewal is late. */
const RENEWAL_LATE = 6 * DAY;

function renewalDaysLeft(view: LicenceView): string | null {
  if (view.kind !== "full" || view.expiresAt === null) return null;
  if (view.expiresAt - view.now > RENEWAL_LATE) return null;
  return `${count(daysLeft(view.expiresAt, view.now), "day")} left`;
}

function activeText(view: LicenceView): string {
  if (view.kind === "trial" && view.expiresAt !== null) {
    const dayText = count(daysLeft(view.expiresAt, view.now), "day");
    if (!view.allowance) return `Trial: ${dayText} left.`;
    return `Trial: ${count(hoursLeft(view.allowance), "hour")} of use left over the next ${dayText}.`;
  }
  if (view.expiresAt !== null) {
    const late = renewalDaysLeft(view);
    return `Subscription${late ? `: ${late}` : " active"}. This PC must go online by ${day(view.expiresAt)} to renew it.`;
  }
  const updates = view.updatesUntil === null ? "" : ` Updates until ${day(view.updatesUntil)}.`;
  return `${view.kind === "full" ? "Licensed." : "Free licence."}${updates}`;
}

export function statusText(view: LicenceView): string {
  switch (view.status) {
    case "active":
      return activeText(view);
    case "expired":
      return `Your ${view.kind === "trial" ? "trial" : "licence"} has ended. You can still view and export your work.`;
    case "reconnect":
      return "Connect to the internet so the app can check the licence. Until then you can view and export your work.";
    case "unlicensed":
      return "Start a 14-day trial, or enter a licence code.";
    case "off":
      return "";
  }
}

export function badgeText(view: LicenceView): string | null {
  switch (view.status) {
    case "active": {
      if (view.kind !== "trial" || view.expiresAt === null) return renewalDaysLeft(view);
      const hours = view.allowance ? hoursLeft(view.allowance) : Infinity;
      return hours <= LOW_HOURS
        ? `${count(hours, "hour")} of use left`
        : `${count(daysLeft(view.expiresAt, view.now), "day")} left`;
    }
    case "expired":
      return view.kind === "trial" ? "Trial ended" : "Licence ended";
    case "reconnect":
      return "Connect to the internet";
    case "unlicensed":
      return "Enter licence";
    case "off":
      return null;
  }
}
