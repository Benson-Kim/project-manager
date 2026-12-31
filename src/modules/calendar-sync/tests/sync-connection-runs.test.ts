import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { calendarSyncFaults } from "@/lib/messages/calendar";
import type { IcsEvent } from "../ics";
import { type SyncDeps, syncConnection } from "../sync-connection";
import { CalendarError, type CalendarPort, errorFor } from "../two-way/calendar-port";
import type { CalendarSyncConfig } from "../two-way/sync-config";
import { type EventLink, outbound, pushedHash } from "../two-way/sync-plan";
import type { LinkChange } from "../two-way/sync-run";
import { createTokenCipher } from "../two-way/token-crypto";

/** Several runs of the real engine against a connection row that behaves as the procedures do. */
const repo = vi.hoisted(() => ({
  getConnectionForSync: vi.fn(),
  listEventLinks: vi.fn(),
  applyLinkChanges: vi.fn(),
  recordSync: vi.fn(),
  recordSyncAttempt: vi.fn(),
  setConnectionCalendar: vi.fn(),
}));
vi.mock("../repository/calendar-connection", () => repo);
const loadTodoEvents = vi.hoisted(() => vi.fn());
vi.mock("../load-todo-events", () => ({ loadTodoEvents }));
vi.mock("../two-way/oauth-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../two-way/oauth-client")>()),
  refreshAccess: async () => ({
    accessToken: "short-lived",
    refreshToken: null,
    expiresInSeconds: 3600,
  }),
}));
const googleCalendar = vi.hoisted(() => vi.fn());
vi.mock("../two-way/google-calendar", () => ({ googleCalendar }));
vi.mock("../two-way/todo-mover", () => ({
  createTodoMover: () => ({ move: async () => true, unplace: async () => false }),
}));

const key = randomBytes(32);
const cipher = createTokenCipher(key);
const config: CalendarSyncConfig = {
  tokenKey: key,
  clients: { google: { clientId: "google-client", clientSecret: null }, microsoft: null },
  redirectUris: {
    google: "http://127.0.0.1:47613/callback",
    microsoft: "http://localhost:47613/callback",
  },
  keyPerComputer: false,
};
const start = new Date("2026-12-11T06:00:00Z").getTime();
const deps = (run: number): SyncDeps => ({
  config,
  cipher,
  fetch: vi.fn(),
  now: new Date(start + run * 3_600_000),
  reportedZone: null,
});

const todo = (id: number): IcsEvent => ({
  uid: `todo-${id}@modulus`,
  title: `Item ${id}`,
  when: { kind: "day", day: "2026-12-20" },
  description: null,
  url: null,
});

let row: {
  status: string;
  failedAttempts: number;
  lastError: string | null;
  lastSync: number | null;
  cursor: string | null;
};
let links: EventLink[];
let run = 0;

beforeEach(() => {
  vi.clearAllMocks();
  row = { status: "active", failedAttempts: 0, lastError: null, lastSync: null, cursor: null };
  links = [];
  repo.getConnectionForSync.mockImplementation(async () => ({
    calendarConnectionId: 7,
    userId: 3,
    provider: "google",
    accountEmail: "pat@example.com",
    sealedRefreshToken: cipher.seal("grant", { userId: 3, purpose: "google" }),
    calendarId: "cal",
    timeZone: "UTC",
    cursor: row.cursor,
    status: row.status,
    rowVer: Buffer.alloc(8),
  }));
  repo.listEventLinks.mockImplementation(async () => [...links]);
  repo.applyLinkChanges.mockImplementation(async (_a, _c, _calendar, changes: LinkChange[]) => {
    for (const change of changes) {
      links = links.filter((link) => link.todoItemId !== change.todoItemId);
      if ("externalEventId" in change) links.push(change as EventLink);
    }
  });
  repo.recordSync.mockImplementation(async (_a, _c, result) => {
    row = {
      status: result.status,
      failedAttempts: 0,
      lastError: result.lastError,
      lastSync: run,
      cursor: result.cursor,
    };
  });
  repo.recordSyncAttempt.mockImplementation(async (_a, _c, { failure, counts }) => {
    if (failure === null) return;
    row.lastError = failure;
    if (counts === false) return;
    row.failedAttempts += 1;
    if (row.failedAttempts >= 3) row.status = "error";
  });
});

function port(over: Partial<CalendarPort>): CalendarPort {
  return {
    ensureCalendar: async () => "cal",
    pullChanges: async (_calendar, cursor) => ({
      changes: [],
      cursor: "next",
      full: cursor === null,
    }),
    readEvent: async () => null,
    createEvent: async (_calendar, _event, { key: id }) => ({ id, etag: "1" }),
    updateEvent: async (_calendar, existing) => ({ id: existing.id, etag: "2" }),
    deleteEvent: async () => undefined,
    ...over,
  };
}

describe("runs of one connection", () => {
  it.each([1, 2])("stays healthy while %i events always fail", async (broken) => {
    const titles = Array.from({ length: broken }, (_, i) => `Item ${i + 1}`);
    googleCalendar.mockReturnValue(
      port({
        createEvent: async (_calendar, event, { key: id }) => {
          if (titles.includes(event.title)) throw errorFor(500);
          return { id, etag: "1" };
        },
      }),
    );
    loadTodoEvents.mockResolvedValue([1, 2, 3, 4].map(todo));

    for (run = 1; run <= 4; run += 1) {
      await syncConnection(3, 7, deps(run));
      expect(row).toMatchObject({
        status: "active",
        failedAttempts: 0,
        lastError: calendarSyncFaults.someUnreached("Google Calendar"),
        lastSync: run,
      });
    }
  });

  it("acts on what was read before a time-out, and never calls the run clean or busy", async () => {
    links = [1, 2, 3, 4, 5, 6].map((id) => ({
      todoItemId: id,
      occursAt: null,
      externalEventId: `ev-${id}`,
      etag: "1",
      pushedHash: pushedHash(outbound(todo(id), "UTC")),
    }));
    loadTodoEvents.mockResolvedValue([1, 2, 3, 4, 5, 6].map(todo));
    let reads = 0;
    googleCalendar.mockReturnValue(
      port({
        readEvent: async (_calendar, id) => {
          if (!id.startsWith("ev-")) return null;
          reads += 1;
          if (run < 3 && reads > 2) throw new CalendarError("unreachable", "timed out");
          return { id, removed: true };
        },
      }),
    );
    const made = () => links.filter((link) => !link.externalEventId.startsWith("ev-")).length;

    for (run = 1; run <= 2; run += 1) {
      reads = 0;
      const before = made();
      await expect(syncConnection(3, 7, deps(run))).resolves.toMatchObject({
        state: "partial",
        left: { why: "someUnreached" },
      });
      expect(made()).toBeGreaterThan(before);
      expect(row).toMatchObject({
        cursor: null,
        lastError: calendarSyncFaults.someUnreached("Google Calendar"),
      });
    }
    reads = 0;
    await expect(syncConnection(3, 7, deps(run))).resolves.toMatchObject({ state: "synced" });
    expect(row).toMatchObject({ cursor: "next", lastError: null });
  });
});
