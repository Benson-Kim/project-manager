import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { resetRateLimits } from "@/lib/rate-limit";

const resolveFeedTokenHash = vi.hoisted(() => vi.fn());
const projectCalendarFile = vi.hoisted(() => vi.fn());
const logRefusal = vi.hoisted(() => vi.fn());
const getSession = vi.hoisted(() => vi.fn());
const getProjectPermissions = vi.hoisted(() => vi.fn());

vi.mock("@/modules/project-calendar/repository/project-calendar", () => ({
  resolveFeedTokenHash,
}));
vi.mock("@/modules/project-calendar/calendar-file", () => ({
  CALENDAR_CONTENT_TYPE: "text/calendar; charset=utf-8",
  projectCalendarFile,
}));
vi.mock("@/lib/refusal-log", () => ({ logRefusal }));
vi.mock("@/lib/auth/provider", () => ({ auth: { getSession } }));
vi.mock("@/modules/projects/repository/project-access", () => ({ getProjectPermissions }));

import { GET as feed } from "@/app/api/calendar-feed/[token]/route";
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
    expect(answers[0]!.cache).toBe("private, no-store");
    const logged = JSON.stringify(logRefusal.mock.calls);
    expect(logged).not.toContain(unknown);
    expect(logged).not.toContain(revoked);
    expect(projectCalendarFile).not.toHaveBeenCalled();
  });

  it("answers a row the owner can no longer read with the same 404", async () => {
    resolveFeedTokenHash.mockResolvedValue({ userId: 4, projectId: 9 });
    projectCalendarFile.mockRejectedValue(new AppError("FORBIDDEN_ROW", "x"));
    const res = await read(randomBytes(32).toString("base64url"));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
  });

  it("serves a live link as the owner, shared items only, never cached", async () => {
    resolveFeedTokenHash.mockResolvedValue({ userId: 4, projectId: 9 });
    const res = await read(randomBytes(32).toString("base64url"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-type")).toMatch(/^text\/calendar/);
    expect(projectCalendarFile).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 9, actorUserId: 4, sharedOnly: true }),
    );
    expect(logRefusal).not.toHaveBeenCalled();
  });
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
