import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";
import { messages } from "@/lib/messages";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const session: Session = { userId: 4, username: "pat", role: "User" };
vi.mock("@/lib/auth/provider", () => ({
  auth: {
    getSession: () => Promise.resolve(session),
    requireSession: () => Promise.resolve(session),
  },
}));
vi.mock("@/lib/licence/write-check", () => ({ refuseIfReadOnly: () => Promise.resolve(false) }));

vi.mock("@/modules/calendar-sync/two-way/person-time-zone", () => ({
  personTimeZone: async () => "Africa/Nairobi",
}));

const repo = vi.hoisted(() => ({ createFeedToken: vi.fn(), revokeFeedToken: vi.fn() }));
vi.mock("../repository/project-calendar", () => ({ ...repo, resolveFeedTokenHash: vi.fn() }));

import { createCalendarFeedTokenAction, revokeCalendarFeedTokenAction } from "../actions";
import { FeedTokenPanel } from "../components/feed-token-panel";
import type { FeedToken } from "../schemas/project-calendar";

const F = messages.projectCalendar.feeds;

const link: FeedToken = {
  calendarFeedTokenId: 12,
  projectId: 9,
  projectName: "Depot",
  label: "Phone",
  createdAtUtc: "2026-12-15T09:00:00.000Z",
  lastUsedAtUtc: null,
};

beforeEach(() => {
  repo.createFeedToken.mockReset().mockResolvedValue(link);
  repo.revokeFeedToken.mockReset().mockResolvedValue({ calendarFeedTokenId: 12 });
});
afterEach(() => vi.unstubAllEnvs());

describe("making a project calendar link", () => {
  it("gives the server's own address, once", async () => {
    vi.stubEnv("AUTH_URL", "https://pm.example.com");
    const result = await createCalendarFeedTokenAction({ projectId: 9, label: "Phone" });
    expect(result).toMatchObject({
      ok: true,
      data: {
        feedToken: link,
        url: expect.stringMatching(/^https:\/\/pm\.example\.com\/api\/calendar-feed\/[\w-]+$/),
      },
    });
  });

  it.each(["http://127.0.0.1:49152", "http://localhost:3000", ""])(
    "is refused where nothing outside the PC could read it (%s), and stores nothing",
    async (address) => {
      vi.stubEnv("AUTH_URL", address);
      const result = await createCalendarFeedTokenAction({ projectId: 9 });
      expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
      expect(repo.createFeedToken).not.toHaveBeenCalled();
    },
  );

  it("gives the desktop's fixed local address while that is open", async () => {
    vi.stubEnv("AUTH_URL", "http://127.0.0.1:49152");
    vi.stubEnv("CALENDAR_FEED_PORT", "47614");
    const result = await createCalendarFeedTokenAction({ projectId: 9 });
    expect(result).toMatchObject({
      ok: true,
      data: {
        url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:47614\/api\/calendar-feed\/[\w-]{43}$/),
      },
    });
  });

  it("can still be turned off there", async () => {
    vi.stubEnv("AUTH_URL", "http://127.0.0.1:49152");
    const result = await revokeCalendarFeedTokenAction({ calendarFeedTokenId: 12 });
    expect(result.ok).toBe(true);
    expect(repo.revokeFeedToken).toHaveBeenCalledWith({ calendarFeedTokenId: 12 }, 4);
  });
});

describe("the calendar links panel", () => {
  const render = (reach: "anywhere" | "this-computer" | null, tokens: FeedToken[] = []) =>
    renderToStaticMarkup(
      createElement(FeedTokenPanel, {
        projectId: 9,
        tokens,
        totalLive: tokens.length,
        reach,
      }),
    );

  it("offers to make a link where one can be read", () => {
    const html = render("anywhere");
    expect(html).toContain("calendar-link-create");
    expect(html).toContain(F.none);
    expect(html).not.toContain(F.unavailable);
  });

  it("says who can read a link made on the desktop", () => {
    const html = render("this-computer");
    expect(html).toContain("calendar-link-create");
    expect(html).toContain(F.intro["this-computer"]);
    expect(html).not.toContain(F.intro.anywhere);
  });

  it("says links are not available, with nothing to fill in, where none can", () => {
    const html = render(null);
    expect(html).toContain(F.unavailable);
    expect(html).not.toContain("calendar-link-create");
    expect(html).not.toContain(F.none);
  });

  it("keeps the links already made, each with its way to turn it off", () => {
    const html = render(null, [link]);
    expect(html).toContain("Phone");
    expect(html).toContain(F.revokeLabel("Phone"));
  });
});
