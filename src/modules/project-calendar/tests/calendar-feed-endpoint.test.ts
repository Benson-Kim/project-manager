import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { resetRateLimits } from "@/lib/rate-limit";

const resolveFeedTokenHash = vi.hoisted(() => vi.fn());
const projectCalendarFile = vi.hoisted(() => vi.fn());
const logRefusal = vi.hoisted(() => vi.fn());
const getSession = vi.hoisted(() => vi.fn());
const getProjectPermissions = vi.hoisted(() => vi.fn());
const resolveCalendarFeed = vi.hoisted(() => vi.fn());
const loadTodoEvents = vi.hoisted(() => vi.fn());
const publicOrigin = vi.hoisted(() => vi.fn());

vi.mock("@/modules/project-calendar/repository/project-calendar", () => ({
  resolveFeedTokenHash,
}));
vi.mock("@/modules/project-calendar/calendar-file", () => ({
  projectCalendarFile,
}));
vi.mock("@/modules/calendar-sync/repository/calendar-feed", () => ({ resolveCalendarFeed }));
vi.mock("@/modules/calendar-sync/load-todo-events", () => ({ loadTodoEvents }));
vi.mock("@/modules/calendar-sync/feed-origin", () => ({ publicOrigin }));
vi.mock("@/modules/calendar-sync/two-way/person-time-zone", () => ({
  personTimeZone: async () => "Africa/Nairobi",
}));
vi.mock("@/lib/refusal-log", () => ({ logRefusal }));
vi.mock("@/lib/auth/provider", () => ({ auth: { getSession } }));
vi.mock("@/modules/projects/repository/project-access", () => ({ getProjectPermissions }));

import { GET as feed } from "@/app/api/calendar-feed/[token]/route";
import { GET as ownFeed } from "@/app/calendar/feed/[token]/route";
import { GET as download } from "@/app/api/projects/[id]/calendar.ics/route";

const feedRequest = () => new Request("http://localhost/api/calendar-feed/x");
const read = (token: string) => feed(feedRequest(), { params: Promise.resolve({ token }) });

describe("GET /api/calendar-feed/<token>", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    projectCalendarFile.mockResolvedValue("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n");
  });

  it("answers every bad link with the same 404, no-store, and never logs the link", async () => {
    const unknown = randomBytes(32).toString("base64url");
    const revoked = randomBytes(32).toString("base64url");
    resolveFeedTokenHash.mockResolvedValue(null);
    const answers = await Promise.all(
      ["", "nope", unknown, revoked].map(async (token) => {
        const res = await read(token);
        return {
          status: res.status,
          body: await res.text(),
          cache: res.headers.get("cache-control"),
          type: res.headers.get("content-type"),
        };
      }),
    );
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    expect(answers[0]!.status).toBe(404);
    expect(answers[0]!.cache).toBe("no-store");
    const logged = JSON.stringify(logRefusal.mock.calls);
    expect(logged).not.toContain(unknown);
    expect(logged).not.toContain(revoked);
    expect(projectCalendarFile).not.toHaveBeenCalled();
  });

  it("answers a row the owner can no longer read with the same 404", async () => {
    resolveFeedTokenHash.mockResolvedValue({ userId: 4, projectId: 9, timeZone: "Asia/Kolkata" });
    projectCalendarFile.mockRejectedValue(new AppError("FORBIDDEN_ROW", "x"));
    const res = await read(randomBytes(32).toString("base64url"));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
  });

  it("serves a live link as the owner, shared items only, never cached", async () => {
    resolveFeedTokenHash.mockResolvedValue({ userId: 4, projectId: 9, timeZone: "Asia/Kolkata" });
    const res = await read(randomBytes(32).toString("base64url"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toMatch(/^text\/calendar/);
    expect(projectCalendarFile).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 9,
        actorUserId: 4,
        sharedOnly: true,
        timeZone: "Asia/Kolkata",
      }),
    );
    expect(logRefusal).not.toHaveBeenCalled();
  });
});

const linkSecret = () => randomBytes(32).toString("base64url");
const readOwn = (token: string) =>
  ownFeed(new Request("http://localhost/calendar/feed/x"), { params: Promise.resolve({ token }) });

describe("GET /calendar/feed/<token>.ics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    publicOrigin.mockReturnValue("https://pm.example.com");
    resolveCalendarFeed.mockResolvedValue({ userId: 4, timeZone: "Asia/Kolkata" });
    loadTodoEvents.mockResolvedValue([
      {
        uid: "todo-5@modulus",
        title: "Site walk",
        when: { kind: "time", start: "2026-12-15T09:00", end: "2026-12-15T10:00" },
        description: null,
        url: null,
      },
    ]);
  });

  it("writes its times in the zone of the person who made the link", async () => {
    const res = await readOwn(`${linkSecret()}.ics`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("DTSTART:20261215T033000Z\r\n");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("takes today from that zone too", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-14T20:00:00Z"), toFake: ["Date"] });
    try {
      await readOwn(`${linkSecret()}.ics`);
      expect(loadTodoEvents).toHaveBeenCalledWith(expect.objectContaining({ today: "2026-12-15" }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("still opens a link from before zones were kept", async () => {
    resolveCalendarFeed.mockResolvedValue({ userId: 4, timeZone: null });
    expect((await readOwn(`${linkSecret()}.ics`)).status).toBe(200);
  });
});

describe("both calendar links", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    publicOrigin.mockReturnValue("https://pm.example.com");
    resolveFeedTokenHash.mockResolvedValue(null);
    resolveCalendarFeed.mockResolvedValue(null);
  });

  const links = [
    ["a project's", (token: string) => read(token), resolveFeedTokenHash],
    ["a person's own", (token: string) => readOwn(`${token}.ics`), resolveCalendarFeed],
  ] as const;

  it.each(links)("%s: a link that does not work is a plain 404", async (_name, open) => {
    const res = await open(linkSecret());
    expect([res.status, await res.text()]).toEqual([404, "Not found"]);
  });

  it.each(links)(
    "%s: guessing is limited before the link is looked up",
    async (_name, open, find) => {
      for (let i = 0; i < 60; i += 1) await open(linkSecret());
      find.mockClear();
      const res = await open(linkSecret());
      expect(res.status).toBe(429);
      expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(find).not.toHaveBeenCalled();
    },
  );

  it.each(links)(
    "%s: a failing database asks the calendar app to come back",
    async (_name, open, find) => {
      const token = linkSecret();
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      find.mockRejectedValue(new Error("down"));
      const res = await open(token);
      expect(res.status).toBe(503);
      expect(res.headers.get("retry-after")).toBe("60");
      expect(JSON.stringify(log.mock.calls)).not.toContain(token);
      log.mockRestore();
    },
  );
});

describe("GET /api/projects/<id>/calendar.ics", () => {
  const get = (id: string) =>
    download(new Request("http://localhost/x"), { params: Promise.resolve({ id }) });

  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    projectCalendarFile.mockResolvedValue("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n");
    getSession.mockResolvedValue({ userId: 4, username: "u", role: "User" });
  });

  it("refuses without a session and reads nothing", async () => {
    getSession.mockResolvedValue(null);
    expect((await get("9")).status).toBe(401);
    expect(projectCalendarFile).not.toHaveBeenCalled();
  });

  it("answers 404 to a viewer without read access to the project", async () => {
    getProjectPermissions.mockResolvedValue(() => false);
    expect((await get("9")).status).toBe(404);
    expect(projectCalendarFile).not.toHaveBeenCalled();
  });

  it("serves the whole calendar, internal items included, to a reader", async () => {
    getProjectPermissions.mockResolvedValue((p: string) => p === "projects:read");
    const res = await get("9");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(projectCalendarFile).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 9, actorUserId: 4, sharedOnly: false }),
    );
  });
});
