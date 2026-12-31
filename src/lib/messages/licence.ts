/**
 * What the desktop app says about its licence: the Licence window, the badge, Settings and notices.
 * Imports nothing, so the Electron bundles can use it. Guardrail: src/tests/messages-tone.test.ts.
 */

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

export const desktopLicence = {
  days: (n: number) => count(n, "day"),
  hours: (n: number) => count(n, "hour"),
  underOneHour: "under 1 hour",
  badge: {
    trial: (days: string, hours: string) => `Trial: ${days} or ${hours} left`,
    trialDays: (days: string) => `Trial: ${days} left`,
    trialLastDay: (hours: string) => `Trial: last day, ${hours} left`,
    trialLowHours: (hours: string) => `Trial: ${hours} of use left`,
    renewal: (days: string) => `${days} left`,
    trialEnded: "Trial ended",
    licenceEnded: "Licence ended",
    reconnect: "Connect to the internet",
    unlicensed: "Enter licence",
    problem: "Licence problem",
    open: (badge: string) => `${badge}. Open licence`,
  },
  status: {
    trial: (days: string, hours: string, end: string) =>
      `Trial: ${days} or ${hours} of use left, whichever ends first. Ends ${end}.`,
    trialDays: (days: string, end: string) => `Trial: ${days} left. Ends ${end}.`,
    trialLastDay: (hours: string, end: string) =>
      `Trial: last day, with ${hours} of use left. Ends ${end}.`,
    trialEndedOn: (end: string) =>
      `Your trial ended on ${end}. You can still view and export your work.`,
    trialHoursUsed:
      "Your trial's hours of use are used up. You can still view and export your work.",
    licenceEnded: "Your licence has ended. You can still view and export your work.",
    reconnect:
      "Connect to the internet and check this PC's date. Until then you can view and export.",
    unlicensed: "Start a trial, or enter a licence code.",
    kept: "This copy was in use before trials started and keeps full use.",
    subscriptionActive: (by: string) =>
      `Subscription active. This PC must go online by ${by} to renew it.`,
    subscriptionLate: (days: string, by: string) =>
      `Subscription: ${days} left. This PC must go online by ${by} to renew it.`,
    full: "Licensed.",
    free: "Free licence.",
    updatesUntil: (until: string) => `Updates until ${until}.`,
  },
  notice: {
    internet: "Activating Modulus needs the internet. A trial must connect at least once a day.",
    required: "Tick the box to continue.",
  },
  ask: "Ask the person who looks after Modulus for a licence code.",
  support: (parts: string) => `Support: ${parts}`,
  supportLicence: (id: string) => `licence ${id}`,
  supportPc: (id: string) => `PC ${id}`,
  supportVersion: (version: string) => `version ${version}`,
  updateNotIncluded: (version: string, until: string) =>
    `Modulus ${version} is not in your licence, which covers updates released until ${until}.`,
  done: {
    codeSent: "We've sent a code to that email.",
    trialStarted: "Your trial has started.",
    activated: "The app is activated.",
    feedbackSent: "Thanks. Your feedback was sent.",
    saved: "Saved.",
    nothingChanged: "Checked just now. Nothing has changed.",
    checkClock: "The licence was checked. Check the date and time on this PC.",
  },
  error: {
    offline: "Couldn't reach the licence service. Check the connection and try again.",
    failed: "That didn't work. Try again in a moment.",
    badCode: "That code didn't work.",
    badEmail: "Enter a full email address.",
    emptyFeedback: "Write your feedback first.",
    rateLimited: "Too many tries. Wait a few minutes.",
    tooSoon: "Wait a moment, then try again.",
    notActivated: "Activate the app first.",
    alreadyLicensed: "This PC already has a licence.",
    unknownLicence: "The licence service does not recognise this licence. Contact support.",
    trialUsed:
      "A trial has already been used with this email or this PC. Enter a licence code instead.",
    mail: "The email could not be sent. Try again in a few minutes.",
    noMachine: "This PC could not be identified, so changes are paused. Restart Modulus.",
    startFailed: "The licence could not be read, so changes are paused. Restart Modulus.",
    other: "Something went wrong.",
  },
} as const;
