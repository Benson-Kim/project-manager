import { z } from "zod";

const CHANNEL = "pm-changes";

let channel: BroadcastChannel | null = null;

export const saveMessageSchema = z
  .object({
    type: z.literal("saved"),
    projectId: z.number().int().positive().nullable(),
    moduleKey: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .max(48)
      .nullable(),
    source: z.enum(["autosave", "commit"]),
  })
  .strict();

export type SaveMessage = z.infer<typeof saveMessageSchema>;

export interface SaveScope {
  projectId?: number | null;
  moduleKey?: string | null;
  source?: "autosave" | "commit";
}

/** Extract `{ projectId, moduleKey }` from an app route pathname for cross-window scoping. */
export function parsePathnameScope(pathname: string): {
  projectId: number | null;
  moduleKey: string | null;
} {
  const projectMatch = pathname.match(/^\/projects\/(\d+)(?:\/([a-z0-9-]+))?/i);
  if (projectMatch) {
    const projectId = Number(projectMatch[1]);
    return {
      projectId: Number.isSafeInteger(projectId) && projectId > 0 ? projectId : null,
      moduleKey: projectMatch[2]?.toLowerCase() ?? "charter",
    };
  }
  const topMatch = pathname.match(/^\/([a-z0-9-]+)/i);
  return {
    projectId: null,
    moduleKey: topMatch ? topMatch[1]!.toLowerCase() : null,
  };
}

/**
 * Decide whether a tab at `currentPathname` needs a server refresh for another tab's save event:
 * - Debounced autosaves (`source === "autosave"`) only refresh tabs viewing the same project & module.
 * - Explicit commits (`source === "commit"`) refresh global views or tabs on the same project.
 */
export function shouldRefreshForSave(event: SaveMessage, currentPathname: string): boolean {
  const current = parsePathnameScope(currentPathname);
  if (event.source === "autosave") {
    if (event.projectId !== current.projectId) return false;
    if (event.moduleKey === null || current.moduleKey === null) return true;
    return event.moduleKey === current.moduleKey;
  }
  if (event.projectId === null || current.projectId === null) return true;
  return event.projectId === current.projectId;
}

function sharedChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  channel ??= new BroadcastChannel(CHANNEL);
  return channel;
}

function currentScope(scope?: SaveScope): SaveMessage {
  const fallback =
    typeof window !== "undefined" && window.location
      ? parsePathnameScope(window.location.pathname)
      : { projectId: null, moduleKey: null };
  return {
    type: "saved",
    projectId: scope?.projectId !== undefined ? scope.projectId : fallback.projectId,
    moduleKey: scope?.moduleKey !== undefined ? scope.moduleKey : fallback.moduleKey,
    source: scope?.source ?? "commit",
  };
}

/**
 * Tells the app's other windows that this one saved, scoped to project/module/source so
 * unrelated tabs skip redundant refreshes (ARCH-10). One channel object sends and listens,
 * and a channel never hears its own message.
 */
export function notifySaved(scope?: SaveScope, ownSource?: SaveMessage["source"]): void {
  const payload = saveMessageSchema.safeParse(currentScope(scope));
  if (!payload.success) return;
  tellThisWindow(ownSource ? { ...payload.data, source: ownSource } : payload.data);
  sharedChannel()?.postMessage(payload.data);
}

const THIS_WINDOW_SAVED = "pm:saved-here";

function tellThisWindow(message: SaveMessage): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  window.dispatchEvent(new CustomEvent(THIS_WINDOW_SAVED, { detail: message }));
}

/** Calls listener whenever this window saves; the other windows are not involved. */
export function onThisWindowSaved(listener: (event: SaveMessage) => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const handler = (event: Event) => listener((event as CustomEvent<SaveMessage>).detail);
  window.addEventListener(THIS_WINDOW_SAVED, handler);
  return () => window.removeEventListener(THIS_WINDOW_SAVED, handler);
}

/** Calls listener whenever another window of the app posts a validated save event. */
export function onOtherWindowSaved(listener: (event: SaveMessage) => void): () => void {
  const listen = sharedChannel();
  if (!listen) return () => undefined;
  const handler = (ev: MessageEvent) => {
    if (ev.data === "saved") {
      listener({ type: "saved", projectId: null, moduleKey: null, source: "commit" });
      return;
    }
    const parsed = saveMessageSchema.safeParse(ev.data);
    if (!parsed.success) return;
    listener(parsed.data);
  };
  listen.addEventListener("message", handler);
  return () => listen.removeEventListener("message", handler);
}
