/** Calendar sync problems, one sentence each. Guardrail: src/tests/messages-tone.test.ts. */
export const calendarSyncFaults = {
  setup: (name: string) => `${name} sync is not working in this version. Your connection is kept.`,
  refused: (name: string) =>
    `${name} did not allow this. Your account or organisation may block it.`,
  busy: (name: string) => `${name} is busy. Sync will try again.`,
  unreachable: "Could not reach the calendar. Sync will try again.",
  full: (name: string) => `${name} storage is full. Free some space, then sync again.`,
  someUnreached: (name: string) => `Some changes did not reach ${name}. They will be tried again.`,
  someRefused: (name: string) => `${name} refused some changes. They will be tried again.`,
} as const;

export const calendarConnect = {
  noCalendarAccess: "Calendar access was not allowed. Connect again and allow it.",
  disconnectedNotRevoked: (name: string) =>
    `Disconnected here. Remove Modulus in your ${name} account settings too.`,
  unavailable: (name: string) => `${name} is not available in this version yet.`,
  setUpElsewhere:
    "Connected from another computer or Windows user. Connect it again to sync from here.",
  finishInBrowser: "Finish signing in in your browser. If nothing happens, connect again.",
  otherComputers: "Other computers and people using this Google account may need to connect again.",
  otherAccountConnected:
    "Calendar connected. Events sent to the earlier account stay in that account.",
} as const;

export const calendarDesktop = {
  title: "Calendar sync",
  signInAgain: "Sign in to Modulus, then connect the calendar again.",
  notFinished: "The calendar was not connected. Connect it again.",
  unconfirmed: "Could not confirm the calendar connection. Look in Settings to see it.",
  browserTitle: "Link not opened",
  browserFailed: "Your web browser could not be opened.",
  browserDetail: "Set a default browser, then try again.",
} as const;
