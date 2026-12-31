import { desktopLicence as M } from "../../src/lib/messages/licence";
import type { LicenceKind, LicenceStatus } from "./policy";

export interface SupportRef {
  /** The first characters of the licence ID; null while this PC holds none. */
  licence: string | null;
  pc: string;
}

export interface LicenceView {
  ok: true;
  status: LicenceStatus;
  kind: LicenceKind | null;
  expiresAt: number | null;
  updatesUntil: number | null;
  now: number;
  allowance?: { usedMs: number; limitMs: number } | null;
  support?: SupportRef;
  version?: string;
  canBuy?: boolean;
  /** Full use comes from having been in use before trials, not from a licence. */
  kept?: boolean;
  internetNoticeAccepted?: boolean;
}

/** An enforcing build that could not start licensing at all. */
export type LicenceProblem = "noMachine" | "startFailed";

export interface LicenceProblemView {
  ok: true;
  problem: LicenceProblem;
  version: string;
}

export interface LicenceSummary {
  text: string;
  badge: string | null;
  /** What the badge is called by a screen reader. */
  badgeName: string | null;
  help: string | null;
  support: string;
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const REASONS: Record<string, string> = {
  offline: M.error.offline,
  failed: M.error.failed,
  invalid: M.error.badCode,
  invalid_input: M.error.badCode,
  invalid_code: M.error.badCode,
  invalid_email: M.error.badEmail,
  empty_feedback: M.error.emptyFeedback,
  rate_limited: M.error.rateLimited,
  too_soon: M.error.tooSoon,
  unlicensed: M.error.notActivated,
  already_licensed: M.error.alreadyLicensed,
  unknown_licence: M.error.unknownLicence,
  trial_used: M.error.trialUsed,
  mail_unavailable: M.error.mail,
  noMachine: M.error.noMachine,
  startFailed: M.error.startFailed,
};

export function reasonText(reason: string): string {
  return REASONS[reason] ?? M.error.other;
}

const two = (n: number) => String(n).padStart(2, "0");

/** YYYY-MM-DD in this PC's time zone. */
export function day(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

function dayAndTime(at: number): string {
  const date = new Date(at);
  return `${day(at)} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export function updateNotIncludedText(version: string, updatesUntil: number): string {
  return M.updateNotIncluded(version, day(updatesUntil));
}

const roundedUp = (ms: number, unit: number) => Math.max(1, Math.ceil(ms / unit));
const daysLeft = (expiresAt: number, now: number) => M.days(roundedUp(expiresAt - now, DAY));

/** The hours of use take over from the days once less than a working day of them is left. */
const LOW_HOURS = 8;

interface TrialLeft {
  lastDay: boolean;
  days: string;
  /** Use left, or on the last day whatever is left of use or of the day; null when not counted. */
  leftMs: number | null;
  useMs: number | null;
}

function trialLeft({ expiresAt, now, allowance }: LicenceView & { expiresAt: number }): TrialLeft {
  const timeMs = expiresAt - now;
  const lastDay = timeMs <= DAY;
  const useMs = allowance ? allowance.limitMs - allowance.usedMs : null;
  const leftMs = lastDay ? Math.min(timeMs, useMs ?? timeMs) : useMs;
  return { lastDay, days: daysLeft(expiresAt, now), leftMs, useMs };
}

function trialBadge(left: TrialLeft): string {
  if (left.leftMs === null) return M.badge.trialDays(left.days);
  const amount = left.leftMs < HOUR ? M.underOneHour : M.hours(roundedUp(left.leftMs, HOUR));
  if (left.lastDay) return M.badge.trialLastDay(amount);
  if (left.leftMs <= LOW_HOURS * HOUR) return M.badge.trialLowHours(amount);
  return M.badge.trial(left.days, amount);
}

function trialText(view: LicenceView & { expiresAt: number }): string {
  const left = trialLeft(view);
  const end = dayAndTime(view.expiresAt);
  if (left.useMs === null) return M.status.trialDays(left.days, end);
  const use = left.useMs < HOUR ? M.underOneHour : M.hours(roundedUp(left.useMs, HOUR));
  return left.lastDay ? M.status.trialLastDay(use, end) : M.status.trial(left.days, use, end);
}

/** A subscription's end date is 7 days past the paid period, so under 6 left means a renewal is late. */
const RENEWAL_LATE = 6 * DAY;

function renewalDaysLeft(view: LicenceView): string | null {
  if (view.kind !== "full" || view.expiresAt === null) return null;
  if (view.expiresAt - view.now > RENEWAL_LATE) return null;
  return daysLeft(view.expiresAt, view.now);
}

function activeText(view: LicenceView): string {
  if (view.kind === "trial" && view.expiresAt !== null) {
    return trialText({ ...view, expiresAt: view.expiresAt });
  }
  if (view.expiresAt !== null) {
    const late = renewalDaysLeft(view);
    return late
      ? M.status.subscriptionLate(late, day(view.expiresAt))
      : M.status.subscriptionActive(day(view.expiresAt));
  }
  const held = view.kind === "full" ? M.status.full : M.status.free;
  return view.updatesUntil === null
    ? held
    : `${held} ${M.status.updatesUntil(day(view.updatesUntil))}`;
}

function endedText(view: LicenceView): string {
  if (view.kind !== "trial") return M.status.licenceEnded;
  const { allowance, expiresAt } = view;
  const hoursUsed = allowance ? allowance.usedMs >= allowance.limitMs : false;
  return hoursUsed || expiresAt === null
    ? M.status.trialHoursUsed
    : M.status.trialEndedOn(dayAndTime(expiresAt));
}

export function statusText(view: LicenceView): string {
  if (view.kept) return M.status.kept;
  switch (view.status) {
    case "active":
      return activeText(view);
    case "expired":
      return endedText(view);
    case "reconnect":
      return M.status.reconnect;
    case "unlicensed":
      return M.status.unlicensed;
    case "off":
      return "";
  }
}

export function helpText(view: LicenceView): string | null {
  return view.status === "expired" || view.status === "unlicensed" ? M.ask : null;
}

export function supportText(version: string, ref?: SupportRef): string {
  const parts = [
    ref?.licence ? M.supportLicence(ref.licence) : null,
    ref ? M.supportPc(ref.pc) : null,
    M.supportVersion(version),
  ];
  return M.support(parts.filter(Boolean).join(", "));
}

interface Badge {
  badge: string;
  badgeName: string;
}

/** The spoken name starts with what is shown, so that voice control finds it by that. */
const badge = (shown: string): Badge => ({ badge: shown, badgeName: M.badge.open(shown) });

function activeBadge(view: LicenceView): Badge | null {
  if (view.kind === "trial" && view.expiresAt !== null) {
    return badge(trialBadge(trialLeft({ ...view, expiresAt: view.expiresAt })));
  }
  const late = renewalDaysLeft(view);
  return late ? badge(M.badge.renewal(late)) : null;
}

export function badgeFor(view: LicenceView): Badge | null {
  if (view.kept) return null;
  switch (view.status) {
    case "active":
      return activeBadge(view);
    case "expired":
      return badge(view.kind === "trial" ? M.badge.trialEnded : M.badge.licenceEnded);
    case "reconnect":
      return badge(M.badge.reconnect);
    case "unlicensed":
      return badge(M.badge.unlicensed);
    case "off":
      return null;
  }
}

export const badgeText = (view: LicenceView): string | null => badgeFor(view)?.badge ?? null;

export function summaryOf(view: LicenceView, version: string): LicenceSummary {
  const shown = badgeFor(view);
  return {
    text: statusText(view),
    badge: shown?.badge ?? null,
    badgeName: shown?.badgeName ?? null,
    help: helpText(view),
    support: supportText(version, view.support),
  };
}

export function problemSummary(problem: LicenceProblem, version: string): LicenceSummary {
  return {
    text: reasonText(problem),
    ...badge(M.badge.problem),
    help: null,
    support: supportText(version),
  };
}
