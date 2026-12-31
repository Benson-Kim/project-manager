import { calendarDesktop } from "../src/lib/messages/calendar";
import {
  CALENDAR_SIGN_IN_EVENT,
  CONNECT_OUTCOME_TEXT,
  readConnectOutcome,
} from "../src/modules/calendar-sync/connect-outcome";

export type SignInPage = {
  getURL: () => string;
  executeJavaScript: (code: string) => Promise<unknown>;
};

/** How long the page has to say how the sign-in went. */
export const ANSWER_LIMIT_MS = 60_000;
/** Covers an answer the page gave just in time and that is still on its way. */
export const ANSWER_GRACE_MS = 2_000;

/** Tells the page a sign-in will not come back, so it stops waiting for one. */
export async function tellSignInStopped(
  page: Pick<SignInPage, "executeJavaScript">,
): Promise<void> {
  try {
    await page.executeJavaScript(
      `window.dispatchEvent(new CustomEvent(${JSON.stringify(CALENDAR_SIGN_IN_EVENT)}))`,
    );
  } catch {
    // The window is gone or still loading: there is no page left waiting.
  }
}

type PageReply = { outcome?: unknown; path?: unknown; shown?: unknown };

const sameOrigin = (a: string, b: string) => {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
};

/**
 * Finishes a sign-in that came back to the loopback listener. Answers what the app still has to
 * tell the person itself, or null when the page has said it.
 */
export async function finishCalendarSignIn(
  page: SignInPage,
  serverUrl: string,
  query: string,
): Promise<string | null> {
  // The reply carries a sign-in code, so it is only ever handed to our own pages.
  if (!sameOrigin(page.getURL(), serverUrl)) return calendarDesktop.notFinished;
  const callback = `/api/calendar-sync/callback?${query}`;
  // The page shows nothing after this, as the app will have spoken for it by then.
  const until = Date.now() + ANSWER_LIMIT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, ANSWER_LIMIT_MS + ANSWER_GRACE_MS, null);
  });
  let result: PageReply | null;
  try {
    // Run in the open page: the route is called with the page's own session, without leaving it.
    const answer = page.executeJavaScript(
      `fetch(${JSON.stringify(callback)}, { credentials: "same-origin", cache: "no-store" }).then(
  (response) => {
    if (Date.now() >= ${JSON.stringify(until)}) return null;
    const landed = new URL(response.url);
    const outcome = landed.searchParams.get("calendar");
    const event = new CustomEvent(${JSON.stringify(CALENDAR_SIGN_IN_EVENT)}, {
      cancelable: true,
      detail: outcome,
    });
    return { outcome, path: landed.pathname, shown: !window.dispatchEvent(event) };
  },
)`,
    );
    result = (await Promise.race([answer, tooLate])) as PageReply | null;
  } catch {
    return calendarDesktop.notFinished;
  } finally {
    clearTimeout(timer);
  }
  if (!result) return calendarDesktop.unconfirmed;
  if (result.shown === true) return null;
  const outcome = readConnectOutcome(result.outcome);
  if (outcome) return CONNECT_OUTCOME_TEXT[outcome];
  return result.path === "/login" ? calendarDesktop.signInAgain : calendarDesktop.notFinished;
}
