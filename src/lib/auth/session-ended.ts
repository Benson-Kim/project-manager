import { useEffect, useState } from "react";
import type { ActionResult } from "@/lib/action";
import { errors } from "@/lib/messages/common";

export type SessionWatchState = "ok" | "ended" | "back" | "switched";

let state: SessionWatchState = "ok";
const listeners = new Set<() => void>();
let checking = false;

function setState(next: SessionWatchState): void {
  if (next === state) return;
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const sessionWatchState = (): SessionWatchState => state;

export function useSessionWatchState(): SessionWatchState {
  const [value, setValue] = useState<SessionWatchState>(sessionWatchState);
  useEffect(() => {
    const read = () => setValue(sessionWatchState());
    read();
    return subscribe(read);
  }, []);
  return value;
}

export function useSessionEnded(): boolean {
  return useSessionWatchState() === "ended";
}

export function sessionMessage(message: string, ended: boolean, extra?: string): string {
  if (message === errors.UNAUTHENTICATED) return errors.sessionEnded;
  const transport =
    message === errors.notReached || message === errors.INTERNAL || message === extra;
  if (transport && state === "switched") return errors.userSwitched;
  return ended && transport ? errors.sessionEnded : message;
}

function isAppSave(method: string, url: string, origin: string): URL | null {
  if (method === "GET" || method === "HEAD") return null;
  const target = new URL(url, origin);
  return target.origin === origin && !target.pathname.startsWith("/api/auth/") ? target : null;
}

export function isEndedResponse(
  method: string,
  url: string,
  response: Pick<Response, "status" | "redirected" | "url">,
  origin: string,
): boolean {
  const target = isAppSave(method, url, origin);
  if (!target) return false;
  if (response.redirected && new URL(response.url, origin).pathname === "/login") return true;
  return response.status === 401 && target.pathname.startsWith("/api/");
}

/** A save the server answered but refused, because the session was withdrawn. */
export function noteSessionResult(result: ActionResult<unknown>): void {
  if (!result.ok && result.error.code === "UNAUTHENTICATED") setState("ended");
}

export function noteUserSwitched(): void {
  setState("switched");
}

export async function checkSession(userId: number): Promise<void> {
  if (checking || (state !== "ended" && state !== "switched")) return;
  checking = true;
  try {
    const response = await window.fetch("/api/auth/session", { cache: "no-store" });
    const session = (await response.json()) as { appToken?: { userId?: unknown } } | null;
    const found = session?.appToken?.userId;
    if (typeof found === "number") setState(found === userId ? "back" : "switched");
  } catch {
  } finally {
    checking = false;
  }
}

export function watchFetch(userId: number): () => void {
  resetSessionWatch();
  const original = window.fetch;
  let active = true;
  const watched: typeof fetch = (...args) => {
    let seen: { method: string; url: string } | null = null;
    try {
      const [input, init] = args;
      const request = typeof Request !== "undefined" && input instanceof Request ? input : null;
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      if (active && method !== "GET" && method !== "HEAD") {
        seen = { method, url: request ? request.url : String(input) };
        if (state === "back") setState("ok");
      }
    } catch {
      seen = null;
    }
    if (seen && state === "switched" && isAppSave(seen.method, seen.url, window.location.origin)) {
      return Promise.reject(new TypeError(errors.userSwitched));
    }
    const sent = original.apply(window, args);
    if (seen) {
      const { method, url } = seen;
      try {
        void sent.then(
          (response) => {
            try {
              if (isEndedResponse(method, url, response, window.location.origin)) {
                setState("ended");
              } else if (response.ok) {
                void checkSession(userId);
              }
            } catch {}
          },
          () => undefined,
        );
      } catch {}
    }
    return sent;
  };
  window.fetch = watched;
  return () => {
    active = false;
    if (window.fetch === watched) window.fetch = original;
  };
}

export function resetSessionWatch(): void {
  checking = false;
  setState("ok");
}
