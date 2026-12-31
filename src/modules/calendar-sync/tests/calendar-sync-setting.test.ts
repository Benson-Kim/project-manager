import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { calendarConnect } from "@/lib/messages/calendar";
import { calendarSync } from "@/lib/messages/projects";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/ui/announcer", () => ({ useAnnouncer: () => ({ announce: vi.fn() }) }));
vi.mock("@/components/ui/toast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/toast")>()),
  useToast: () => ({ toast: vi.fn() }),
}));
vi.mock("../actions/connections", () => ({
  connectIcloudAction: vi.fn(),
  deleteCalendarConnectionAction: vi.fn(),
  startCalendarConnectAction: vi.fn(),
  syncCalendarConnectionAction: vi.fn(),
}));

import { ActionButton, CalendarSyncSetting } from "../components/calendar-sync-setting";
import { nextFocus } from "../components/use-kept-focus";
import type { ReachableConnection } from "../connection-reach";

const M = calendarSync.twoWay;
const none = { google: false, microsoft: false, icloud: true };
const all = { google: true, microsoft: true, icloud: true };

const google: ReachableConnection = {
  calendarConnectionId: 7,
  provider: "google",
  accountEmail: "pat@example.com",
  timeZone: "Africa/Nairobi",
  lastSync: null,
  status: "active",
  lastErrorKind: null,
  createdAt: "2026-12-14T09:00:00.000Z",
  reachable: true,
};

const render = (connections: ReachableConnection[], ready = all) =>
  renderToStaticMarkup(createElement(CalendarSyncSetting, { connections, ready }));

const tag = (html: string, testId: string) =>
  html.match(new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`))?.[0] ?? "";

describe("a calendar this version cannot connect to", () => {
  it("stays in the tab order and says why in text the button points to", () => {
    const html = render([], none);
    const button = tag(html, "calendar-sync-connect-google");

    expect(button).toContain('aria-disabled="true"');
    expect(button).toContain('aria-describedby="calendar-unavailable-google"');
    expect(button).not.toMatch(/\sdisabled=|\stitle=/);
    expect(html).toContain('id="calendar-unavailable-google"');
    expect(html).toContain(calendarConnect.unavailable("Google Calendar"));
    expect(html).toContain(calendarConnect.unavailable("Outlook"));
  });

  it("leaves iCloud usable", () => {
    const html = render([], none);

    expect(tag(html, "calendar-sync-connect-icloud")).not.toContain("aria-disabled=");
    expect(html).not.toContain('id="calendar-unavailable-icloud"');
  });

  it("points a connected one's button at the line that says why", () => {
    const html = render([google], none);
    const button = tag(html, "calendar-sync-now");

    expect(button).toContain('aria-disabled="true"');
    expect(button).toContain('aria-describedby="calendar-status-google"');
    expect(html).toContain('id="calendar-status-google"');
  });

  it("does nothing when pressed", () => {
    const onClick = vi.fn();
    ActionButton({ unavailable: true, onClick }).props.onClick();
    expect(onClick).not.toHaveBeenCalled();
    ActionButton({ unavailable: false, onClick }).props.onClick();
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe("a calendar connected from another computer", () => {
  it("offers to connect again instead of syncing", () => {
    const html = render([{ ...google, reachable: false }]);

    expect(html).toContain(calendarConnect.setUpElsewhere);
    expect(html).toContain(M.connectAgain);
    expect(html).not.toContain('data-testid="calendar-sync-now"');
  });
});

describe("where the focus goes", () => {
  const root = { isConnected: true };
  const target = { isConnected: true };
  const body = {};
  const gone = { isConnected: false };

  it("goes to what was asked for when the focused control has gone", () => {
    expect(nextFocus({ target, root, active: body, body, held: gone })).toBe(target);
    expect(nextFocus({ target, root, active: root, body, held: root })).toBe(target);
  });

  it("is not taken from something else the person moved to", () => {
    expect(nextFocus({ target, root, active: {}, body, held: gone })).toBeNull();
  });

  it("stays in the panel when a control is removed by someone else", () => {
    expect(nextFocus({ target: null, root, active: body, body, held: gone })).toBe(root);
  });

  it("is left alone when the person left the panel", () => {
    expect(nextFocus({ target: null, root, active: body, body, held: target })).toBeNull();
    expect(nextFocus({ target: null, root, active: body, body, held: null })).toBeNull();
  });
});
