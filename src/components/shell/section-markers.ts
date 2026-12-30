export type PageMarkerState = "empty" | "new" | "changed" | "seen";
export type GroupMarkerState = "empty" | "new" | "seen";

export const SEEN_STORAGE_KEY = "pm:section-seen";
export const RUN_COOKIE = "pm-run";

/** Whose marks these are: a different app run, person or day starts from nothing. */
export interface SeenScope {
  run: string;
  user: number;
  day: string;
}

export interface SeenStore extends SeenScope {
  /** projectId -> section segment -> the content stamp when it was opened. */
  seen: Record<string, Record<string, number>>;
}

export function markerState(
  content: { hasContent: boolean; stamp: number },
  seenStamp: number | undefined,
): PageMarkerState {
  if (!content.hasContent) return "empty";
  if (seenStamp === undefined) return "new";
  return content.stamp > seenStamp ? "changed" : "seen";
}

export function groupMarkerState(states: readonly PageMarkerState[]): GroupMarkerState | null {
  if (states.length === 0) return null;
  if (states.some((state) => state === "new" || state === "changed")) return "new";
  return states.includes("seen") ? "seen" : "empty";
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The stored value's people, or none when it is damaged or from another run or day. */
function storedUsers(raw: string | null, scope: SeenScope): Record<string, unknown> {
  if (!raw) return {};
  try {
    const stored: unknown = JSON.parse(raw);
    if (!isRecord(stored) || stored.run !== scope.run || stored.day !== scope.day) return {};
    return isRecord(stored.users) ? stored.users : {};
  } catch {
    return {};
  }
}

export function parseSeen(raw: string | null, scope: SeenScope): SeenStore {
  const own = storedUsers(raw, scope)[scope.user];
  const projects = isRecord(own) ? Object.entries(own).filter(([, pages]) => isRecord(pages)) : [];
  return { ...scope, seen: Object.fromEntries(projects) as SeenStore["seen"] };
}

/** The value to store: this person's marks set, and everyone else's kept for the same run and day. */
export function serializeSeen(raw: string | null, store: SeenStore): string {
  const { run, day, user, seen } = store;
  return JSON.stringify({ run, day, users: { ...storedUsers(raw, store), [user]: seen } });
}

export function withSeen(
  store: SeenStore,
  projectId: number,
  segment: string,
  stamp: number,
): SeenStore {
  const project = store.seen[projectId] ?? {};
  return { ...store, seen: { ...store.seen, [projectId]: { ...project, [segment]: stamp } } };
}

/**
 * The id of this run of the app or browser, kept in a cookie with no expiry: closing the browser
 * ends it, and the desktop app removes it when it closes to the tray. Nothing on the server reads it.
 */
export function currentRun(
  jar: { cookie: string },
  secure: boolean,
  mint: () => string = () => Math.random().toString(36).slice(2, 12),
): string {
  const prefix = `${RUN_COOKIE}=`;
  const found = jar.cookie.split("; ").find((part) => part.startsWith(prefix));
  if (found) return found.slice(prefix.length);
  const run = mint();
  jar.cookie = `${prefix}${run}; path=/; samesite=strict${secure ? "; secure" : ""}`;
  return run;
}
