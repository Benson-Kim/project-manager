import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadPicture } from "@/components/ui/attachments/upload-picture";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { errors } from "@/lib/messages/common";
import {
  checkSession,
  isEndedResponse,
  noteSessionResult,
  resetSessionWatch,
  sessionMessage,
  sessionWatchState,
  watchFetch,
} from "../session-ended";

const ORIGIN = "http://app.test";
const answer = (status: number, redirectedTo?: string) => ({
  status,
  ok: status < 300,
  redirected: redirectedTo !== undefined,
  url: redirectedTo ?? `${ORIGIN}/projects/1`,
});

function browser(fetch: (input: unknown, init?: RequestInit) => Promise<unknown>) {
  const window = { fetch: vi.fn(fetch), location: { origin: ORIGIN } };
  vi.stubGlobal("window", window);
  return window;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  resetSessionWatch();
  vi.unstubAllGlobals();
});

describe("isEndedResponse", () => {
  const login = answer(200, `${ORIGIN}/login?reason=expired`);

  it("knows a save sent on to sign-in, and a refused API save", () => {
    expect(isEndedResponse("POST", "/projects/1", login, ORIGIN)).toBe(true);
    expect(isEndedResponse("POST", "/api/files", answer(401), ORIGIN)).toBe(true);
  });

  it("leaves reads, sign-in calls, other hosts and other failures alone", () => {
    expect(isEndedResponse("GET", "/projects/1", login, ORIGIN)).toBe(false);
    expect(isEndedResponse("POST", "/api/auth/session", answer(401), ORIGIN)).toBe(false);
    expect(isEndedResponse("POST", "http://other.test/api/x", answer(401), ORIGIN)).toBe(false);
    expect(isEndedResponse("POST", "/api/files", answer(500), ORIGIN)).toBe(false);
  });
});

describe("sessionMessage", () => {
  it("replaces transport failures only once the session is known to have ended", () => {
    for (const message of [errors.notReached, errors.INTERNAL, "Could not save."]) {
      expect(sessionMessage(message, false, "Could not save.")).toBe(message);
      expect(sessionMessage(message, true, "Could not save.")).toBe(errors.sessionEnded);
    }
    expect(sessionMessage(errors.CONFLICT, true)).toBe(errors.CONFLICT);
    expect(sessionMessage(errors.UNAUTHENTICATED, false)).toBe(errors.sessionEnded);
  });

  it("gives a refused result the sign-in link in the form's summary", () => {
    const html = renderToStaticMarkup(
      createElement(ErrorSummary, { message: errors.UNAUTHENTICATED }),
    );
    expect(html).toContain(errors.sessionEnded);
    expect(html).toContain('href="/login"');
  });
});

describe("watchFetch", () => {
  it("hands over the same arguments, promise and response", async () => {
    const response = answer(200);
    const sent = Promise.resolve(response);
    const window = browser(() => sent);
    const original = window.fetch;
    const restore = watchFetch(7);
    const init = { method: "POST", body: "typed" };
    expect(window.fetch("/projects/1", init)).toBe(sent);
    expect(original).toHaveBeenCalledWith("/projects/1", init);
    await expect(sent).resolves.toBe(response);
    restore();
    expect(window.fetch).toBe(original);
  });

  it("keeps a rejection as it was and reports no ended session", async () => {
    const failure = new TypeError("offline");
    const window = browser(() => Promise.reject(failure));
    watchFetch(7);
    await expect(window.fetch("/projects/1", { method: "POST" })).rejects.toBe(failure);
    expect(sessionWatchState()).toBe("ok");
  });

  it("leaves a later wrapper in place", () => {
    const window = browser(async () => answer(200));
    const restore = watchFetch(7);
    const later = vi.fn();
    window.fetch = later;
    restore();
    expect(window.fetch).toBe(later);
  });

  it.each([
    [{ appToken: { userId: 7 } }, "back"],
    [{ appToken: { userId: 8 } }, "switched"],
    [null, "ended"],
  ])("after the session ended, %j leaves it %s", async (session, expected) => {
    const window = browser(async (input) =>
      input === "/api/auth/session"
        ? { json: async () => session }
        : answer(200, `${ORIGIN}/login`),
    );
    watchFetch(7);
    await window.fetch("/projects/1", { method: "POST" });
    await settle();
    expect(sessionWatchState()).toBe("ended");
    await checkSession(7);
    expect(sessionWatchState()).toBe(expected);
  });

  it("asks about the session only after it ended", async () => {
    const window = browser(async () => answer(200));
    await checkSession(7);
    expect(window.fetch).not.toHaveBeenCalled();
  });
});

describe("a save refused because the session was withdrawn", () => {
  const refused = (code: "UNAUTHENTICATED" | "FORBIDDEN") =>
    ({ ok: false, error: { code, message: errors[code] } }) as const;

  it("counts as an ended session", () => {
    noteSessionResult(refused("UNAUTHENTICATED"));
    expect(sessionWatchState()).toBe("ended");
  });

  it("leaves any other answer alone", () => {
    noteSessionResult({ ok: true, data: null });
    noteSessionResult(refused("FORBIDDEN"));
    expect(sessionWatchState()).toBe("ok");
  });
});

describe("a picture sent after the session ended", () => {
  it("shows the server's words and may be sent again", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { ok: false, error: { code: "UNAUTHENTICATED", message: errors.UNAUTHENTICATED } },
          { status: 401 },
        ),
      ),
    );
    await expect(uploadPicture("whiteboard", 1, "a.png", new Blob(["x"]))).resolves.toEqual({
      ok: false,
      message: errors.UNAUTHENTICATED,
      permanent: false,
    });
  });
});
