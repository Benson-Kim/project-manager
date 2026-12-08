/**
 * Closed allowlist of DataView module keys that may persist view-mode and
 * datasheet-layout preferences (app.ViewPreference + view:<moduleKey> cookies).
 */
export const VIEW_PREFERENCE_MODULES = [
  "assumptions-constraints",
  "boards",
  "checklists",
  "daily-activities",
  "decisions",
  "key-deliverables",
  "keywords",
  "kitchen-sink",
  "meetings",
  "notes",
  "objectives",
  "parking-lot",
  "projects",
  "questions-answers",
  "requirements",
  "risks-issues",
  "stakeholders",
  "suppliers",
  "todo-items",
] as const;

export type ViewPreferenceModule = (typeof VIEW_PREFERENCE_MODULES)[number];
