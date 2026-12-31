import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { googleCalendar } from "../two-way/google-calendar";
import { icloudCalendar } from "../two-way/icloud-calendar";
import { microsoftCalendar } from "../two-way/microsoft-calendar";

const EVENT = {
  title: "Inspect",
  description: "Project: Bridge",
  when: { kind: "day" as const, day: "2026-12-14" },
};
const NEW = { key: "ab".repeat(32), mayExist: false };
const secret = () => randomBytes(12).toString("hex");

const answering = () =>
  vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ id: "e1", etag: "1" }), {
        status: 201,
        headers: { etag: '"1"' },
      }),
  );

const sentBody = (fetchImpl: ReturnType<typeof answering>) => {
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  return String(fetchImpl.mock.calls[0]![1].body);
};
const fieldsOf = (body: string) => Object.keys(JSON.parse(body)).sort();

describe("what a new event carries to each provider", () => {
  it("sends Google these fields and no others", async () => {
    const fetchImpl = answering();
    await googleCalendar(fetchImpl, secret()).createEvent("c", EVENT, NEW);
    expect(fieldsOf(sentBody(fetchImpl))).toEqual([
      "description",
      "end",
      "id",
      "start",
      "status",
      "summary",
      "transparency",
    ]);
  });

  it("sends Outlook these fields and no others", async () => {
    const fetchImpl = answering();
    await microsoftCalendar(fetchImpl, secret()).createEvent("c", EVENT, NEW);
    expect(fieldsOf(sentBody(fetchImpl))).toEqual([
      "body",
      "end",
      "isAllDay",
      "isReminderOn",
      "showAs",
      "singleValueExtendedProperties",
      "start",
      "subject",
    ]);
  });

  it("sends iCloud these lines and no others", async () => {
    const fetchImpl = answering();
    const credentials = { appleId: "person@example.com", appPassword: secret() };
    await icloudCalendar(fetchImpl, credentials, "UTC").createEvent(
      "https://p07-caldav.icloud.com/77/calendars/todos/",
      EVENT,
      NEW,
    );
    const names = sentBody(fetchImpl)
      .trimEnd()
      .split("\r\n")
      .map((line) => line.split(/[;:]/)[0]);
    expect(names).toEqual([
      "BEGIN",
      "VERSION",
      "PRODID",
      "BEGIN",
      "UID",
      "DTSTAMP",
      "DTSTART",
      "DTEND",
      "SUMMARY",
      "DESCRIPTION",
      "TRANSP",
      "END",
      "END",
    ]);
  });
});
