import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { calendarDesktop } from "../../src/lib/messages/calendar";
import {
  CALENDAR_SIGN_IN_EVENT,
  CONNECT_OUTCOME_TEXT,
} from "../../src/modules/calendar-sync/connect-outcome";
import {
  ANSWER_GRACE_MS,
  ANSWER_LIMIT_MS,
  finishCalendarSignIn,
  type SignInPage,
  tellSignInStopped,
} from "../calendar-reply";

const SERVER = "http://127.0.0.1:3100";

/** A page that runs the script against a stand-in fetch and window; it has no way to navigate. */
function page(landedOn: string, listens: boolean) {
  const fetched: string[] = [];
  const heard: unknown[] = [];
  const window = new EventTarget();
  window.addEventListener(CALENDAR_SIGN_IN_EVENT, (event) => {
    heard.push((event as CustomEvent).detail);
    if (listens) event.preventDefault();
  });
  const fetch = async (path: string) => {
    fetched.push(path);
    return { url: `${SERVER}${landedOn}` };
  };
  const contents: SignInPage = {
    getURL: () => `${SERVER}/projects/4`,
    executeJavaScript: (code) =>
      new Function("fetch", "window", `return ${code}`)(fetch, window) as Promise<unknown>,
  };
  return { contents, fetched, heard };
}

describe("finishing a calendar sign-in on the open page", () => {
  const query = `code=${randomBytes(8).toString("hex")}&state=s`;

  it("calls the callback from the page and leaves the telling to it", async () => {
    const open = page("/settings?calendar=connected", true);
    await expect(finishCalendarSignIn(open.contents, SERVER, query)).resolves.toBeNull();
    expect(open.fetched).toEqual([`/api/calendar-sync/callback?${query}`]);
    expect(open.heard).toEqual(["connected"]);
  });

  it("says it itself when the page is not listening", async () => {
    const open = page("/settings?calendar=refused", false);
    await expect(finishCalendarSignIn(open.contents, SERVER, query)).resolves.toBe(
      CONNECT_OUTCOME_TEXT.refused,
    );
  });

  it("asks the person to sign in when their session has ended", async () => {
    const open = page("/login?reason=expired", false);
    await expect(finishCalendarSignIn(open.contents, SERVER, query)).resolves.toBe(
      calendarDesktop.signInAgain,
    );
  });

  it("keeps the code from a page that is not ours", async () => {
    const executeJavaScript = vi.fn();
    const other = { getURL: () => "chrome-error://chromewebdata/", executeJavaScript };
    await expect(finishCalendarSignIn(other, SERVER, query)).resolves.toBe(
      calendarDesktop.notFinished,
    );
    expect(executeJavaScript).not.toHaveBeenCalled();
  });

  it("stops waiting for a page that never answers, and sends the person to Settings", async () => {
    vi.useFakeTimers();
    const silent = { getURL: () => SERVER, executeJavaScript: () => new Promise<never>(() => {}) };
    const told = finishCalendarSignIn(silent, SERVER, query);
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS + ANSWER_GRACE_MS);
    await expect(told).resolves.toBe(calendarDesktop.unconfirmed);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it("shows nothing in the page once the app has given up on it", async () => {
    vi.useFakeTimers();
    const open = page("/settings?calendar=connected", true);
    const late: SignInPage = {
      ...open.contents,
      executeJavaScript: (code) => {
        vi.advanceTimersByTime(ANSWER_LIMIT_MS);
        return open.contents.executeJavaScript(code);
      },
    };
    await expect(finishCalendarSignIn(late, SERVER, query)).resolves.toBe(
      calendarDesktop.unconfirmed,
    );
    expect(open.heard).toEqual([]);
    vi.useRealTimers();
  });

  it("says so when the page cannot make the call", async () => {
    const broken = {
      getURL: () => SERVER,
      executeJavaScript: () => Promise.reject(new Error("page gone")),
    };
    await expect(finishCalendarSignIn(broken, SERVER, query)).resolves.toBe(
      calendarDesktop.notFinished,
    );
  });
});

describe("telling the page that no sign-in reply is coming", () => {
  it("raises the sign-in event with no outcome", async () => {
    const open = page("/", false);
    await tellSignInStopped(open.contents);
    expect(open.heard).toEqual([null]);
  });

  it("lets a window that has gone be", async () => {
    const gone = {
      executeJavaScript: () => {
        throw new Error("destroyed");
      },
    };
    await expect(tellSignInStopped(gone)).resolves.toBeUndefined();
  });
});
