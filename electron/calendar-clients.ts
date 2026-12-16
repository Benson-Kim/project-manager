export type CalendarClients = {
  googleClientId: string;
  /** Google issues one to desktop apps and does not treat it as confidential. */
  googleClientSecret: string;
  microsoftClientId: string;
};

declare const __CALENDAR_CLIENTS__: CalendarClients | undefined;

/** The calendar sign-in clients built into this release; an empty ID leaves that calendar off. */
export const CALENDAR_CLIENTS: Readonly<CalendarClients> = Object.freeze(
  typeof __CALENDAR_CLIENTS__ === "undefined"
    ? { googleClientId: "", googleClientSecret: "", microsoftClientId: "" }
    : { ...__CALENDAR_CLIENTS__ },
);
