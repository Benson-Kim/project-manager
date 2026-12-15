export const OAUTH_PROVIDERS = ["google", "microsoft"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];
export const CALENDAR_PROVIDERS = [...OAUTH_PROVIDERS, "icloud"] as const;
export type CalendarProvider = (typeof CALENDAR_PROVIDERS)[number];
