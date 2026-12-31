import { randomBytes } from "node:crypto";
import { execProc } from "@/tests/db-mock";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => import("@/tests/db-mock"));

import {
  applyLinkChanges,
  deleteCalendarConnection,
  findAccountCalendar,
  getConnectionForSync,
  listActiveConnections,
  listEventLinks,
  listMyCalendarConnections,
  recordSync,
  recordSyncAttempt,
  saveCalendarConnection,
} from "../repository/calendar-connection";

const summaryRow = {
  CalendarConnectionId: 4,
  Provider: "google",
  AccountEmail: "pat@example.com",
  TimeZone: "Africa/Nairobi",
  LastSyncUtc: null,
  Status: "active",
  LastErrorKind: null,
  CreatedAtUtc: new Date("2026-12-11T08:00:00Z"),
};

const summary = {
  calendarConnectionId: 4,
  provider: "google",
  accountEmail: "pat@example.com",
  timeZone: "Africa/Nairobi",
  lastSync: null,
  status: "active",
  lastErrorKind: null,
  createdAt: "2026-12-11T08:00:00.000Z",
};

describe("calendar connection repository", () => {
  beforeEach(() => execProc.mockReset());

  it("lists the person's own connections", async () => {
    execProc.mockResolvedValue([{ ...summaryRow, LastSyncUtc: new Date("2026-12-11T09:30:00Z") }]);
    const list = await listMyCalendarConnections(7);
    expect(execProc).toHaveBeenCalledWith("usp_CalendarConnection_ListMine", { ActorUserId: 7 });
    expect(list).toEqual([{ ...summary, lastSync: "2026-12-11T09:30:00.000Z" }]);
  });

  it("saves the sealed token as bytes, never as text", async () => {
    execProc.mockResolvedValue([summaryRow]);
    const sealed = randomBytes(48);
    const saved = await saveCalendarConnection(7, {
      provider: "google",
      accountEmail: "pat@example.com",
      sealedRefreshToken: sealed,
      calendarId: null,
      timeZone: "Africa/Nairobi",
      emailHash: "e-hash",
      subjectHash: "s-hash",
      clientIdHash: "c-hash",
      replaced: { accountEmail: "sam@example.com", emailHash: "o-hash" },
    });
    expect(execProc).toHaveBeenCalledWith("usp_CalendarConnection_Save", {
      ActorUserId: 7,
      Provider: "google",
      AccountEmail: "pat@example.com",
      EncryptedRefreshToken: sealed,
      CalendarId: null,
      TimeZone: "Africa/Nairobi",
      AccountEmailHash: "e-hash",
      AccountSubjectHash: "s-hash",
      ClientIdHash: "c-hash",
      OtherAccountEmail: "sam@example.com",
      OtherAccountEmailHash: "o-hash",
    });
    expect(Buffer.isBuffer(execProc.mock.calls[0]![1].EncryptedRefreshToken)).toBe(true);
    expect(saved).toEqual(summary);
  });

  it("refuses an unknown time zone before reaching the database", async () => {
    await expect(
      saveCalendarConnection(7, {
        provider: "icloud",
        accountEmail: "pat@example.com",
        sealedRefreshToken: randomBytes(16),
        calendarId: null,
        timeZone: "Mars/Olympus",
        emailHash: "e-hash",
        subjectHash: null,
        clientIdHash: null,
        replaced: null,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(execProc).not.toHaveBeenCalled();
  });

  it("deletes by id for the acting person", async () => {
    execProc.mockResolvedValue([]);
    await deleteCalendarConnection(7, 4, "e-hash");
    expect(execProc).toHaveBeenCalledWith("usp_CalendarConnection_Delete", {
      ActorUserId: 7,
      CalendarConnectionId: 4,
      AccountEmailHash: "e-hash",
    });
  });

  it("finds the calendar an account already has, or none", async () => {
    const account = {
      provider: "icloud" as const,
      accountEmail: "pat@example.com",
      emailHash: "e-hash",
      subjectHash: null,
    };
    execProc.mockResolvedValueOnce([{ CalendarId: "kept" }]).mockResolvedValueOnce([]);
    expect(await findAccountCalendar(7, account)).toBe("kept");
    expect(await findAccountCalendar(7, account)).toBeNull();
    expect(execProc).toHaveBeenCalledWith("usp_CalendarConnection_FindCalendar", {
      ActorUserId: 7,
      Provider: "icloud",
      AccountEmail: "pat@example.com",
      AccountEmailHash: "e-hash",
      AccountSubjectHash: null,
    });
  });

  it("reads a connection for a sync with its sealed token and row version", async () => {
    const sealed = randomBytes(48);
    const rowVer = randomBytes(8);
    execProc.mockResolvedValue([
      {
        CalendarConnectionId: 4,
        UserId: 7,
        Provider: "microsoft",
        AccountEmail: "pat@example.com",
        EncryptedRefreshToken: sealed,
        CalendarId: "cal-1",
        TimeZone: "America/Sao_Paulo",
        SyncToken: "delta-1",
        LastSyncUtc: null,
        Status: "active",
        RowVer: rowVer,
        ClientIdHash: null,
      },
    ]);
    const connection = await getConnectionForSync(7, 4);
    expect(execProc).toHaveBeenCalledWith("usp_CalendarConnection_GetForSync", {
      ActorUserId: 7,
      CalendarConnectionId: 4,
    });
    expect(connection).toEqual({
      calendarConnectionId: 4,
      userId: 7,
      provider: "microsoft",
      accountEmail: "pat@example.com",
      sealedRefreshToken: sealed,
      calendarId: "cal-1",
      timeZone: "America/Sao_Paulo",
      cursor: "delta-1",
      status: "active",
      rowVer,
      clientIdHash: null,
    });
  });

  it("lists active connections for the background sync, capped", async () => {
    execProc.mockResolvedValue([{ CalendarConnectionId: 4, UserId: 7 }]);
    expect(await listActiveConnections()).toEqual([{ calendarConnectionId: 4, userId: 7 }]);
    expect(execProc).toHaveBeenCalledWith("usp_CalendarConnection_ListActive", { Limit: 500 });
  });

  it("maps an occurrence date to YYYY-MM-DD and keeps an undated link as null", async () => {
    execProc.mockResolvedValue([
      {
        TodoItemId: 11,
        OccursAt: new Date("2027-03-14T09:30:00Z"),
        ExternalEventId: "ev-1",
        ETag: '"3"',
        PushedHash: "h1",
        OverdueDay: null,
        OverdueStart: null,
        OverdueEnd: null,
      },
      {
        TodoItemId: 12,
        OccursAt: null,
        ExternalEventId: "ev-2",
        ETag: null,
        PushedHash: "h2",
        OverdueDay: new Date("2027-02-10T00:00:00Z"),
        OverdueStart: new Date("2027-02-10T09:00:00Z"),
        OverdueEnd: new Date("2027-02-10T10:00:00Z"),
      },
      {
        TodoItemId: 13,
        OccursAt: null,
        ExternalEventId: "ev-3",
        ETag: null,
        PushedHash: "h3",
        OverdueDay: new Date("2027-02-11T00:00:00Z"),
        OverdueStart: null,
        OverdueEnd: null,
      },
    ]);
    const links = await listEventLinks(7, 4, "2027-03-01");
    expect(execProc).toHaveBeenCalledWith("usp_CalendarEventLink_List", {
      ActorUserId: 7,
      CalendarConnectionId: 4,
      WindowFrom: "2027-03-01",
    });
    expect(links).toEqual([
      {
        todoItemId: 11,
        occursAt: "2027-03-14T09:30:00",
        externalEventId: "ev-1",
        etag: '"3"',
        pushedHash: "h1",
        overdue: null,
      },
      {
        todoItemId: 12,
        occursAt: null,
        externalEventId: "ev-2",
        etag: null,
        pushedHash: "h2",
        overdue: { kind: "time", start: "2027-02-10T09:00", end: "2027-02-10T10:00" },
      },
      {
        todoItemId: 13,
        occursAt: null,
        externalEventId: "ev-3",
        etag: null,
        pushedHash: "h3",
        overdue: { kind: "day", day: "2027-02-11" },
      },
    ]);
  });

  it("sends link changes as one JSON list and skips an empty one", async () => {
    await applyLinkChanges(7, 4, "cal-1", []);
    expect(execProc).not.toHaveBeenCalled();

    execProc.mockResolvedValue([]);
    const changes = [
      {
        todoItemId: 11,
        occursAt: "2027-03-14T09:30:00",
        externalEventId: "ev-1",
        etag: null,
        pushedHash: "h1",
      },
      { todoItemId: 12, occursAt: null, remove: true as const },
    ];
    await applyLinkChanges(7, 4, "cal-1", changes);
    expect(execProc).toHaveBeenCalledWith("usp_CalendarEventLink_Apply", {
      ActorUserId: 7,
      CalendarConnectionId: 4,
      Changes: JSON.stringify(changes),
      CalendarId: "cal-1",
    });
  });

  it("records a sync with the calendar it wrote to, and only a known zone", async () => {
    execProc.mockResolvedValue([]);
    const rowVer = randomBytes(8);
    await recordSync(
      7,
      { calendarConnectionId: 4, rowVer },
      { status: "active", cursor: "c2", calendarId: "cal-2", timeZone: "Asia/Kathmandu" },
    );
    expect(execProc).toHaveBeenCalledWith("usp_CalendarConnection_RecordSync", {
      ActorUserId: 7,
      CalendarConnectionId: 4,
      RowVer: rowVer,
      SyncToken: "c2",
      Status: "active",
      LastError: null,
      EncryptedRefreshToken: null,
      TimeZone: "Asia/Kathmandu",
      CalendarId: "cal-2",
      LinksBefore: null,
      LastErrorKind: null,
    });

    await expect(
      recordSync(
        7,
        { calendarConnectionId: 4, rowVer },
        { status: "active", cursor: null, calendarId: null, timeZone: "Nowhere/City" },
      ),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("notes a sync that did not finish, with the row version it read", async () => {
    execProc.mockResolvedValue([]);
    const rowVer = Buffer.from([0, 0, 0, 0, 0, 0, 0, 5]);
    await recordSyncAttempt(
      7,
      { calendarConnectionId: 4, rowVer },
      { failure: "503", sealedRefreshToken: null },
    );
    expect(execProc).toHaveBeenCalledWith("usp_CalendarConnection_RecordAttempt", {
      ActorUserId: 7,
      CalendarConnectionId: 4,
      RowVer: rowVer,
      EncryptedRefreshToken: null,
      LastError: "503",
    });
  });
});
