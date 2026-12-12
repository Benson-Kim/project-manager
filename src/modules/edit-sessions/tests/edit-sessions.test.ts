import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

let session: Session | null = { userId: 7, username: "pm", role: "User" };
vi.mock("@/lib/auth/provider", () => ({
  auth: {
    getSession: () => Promise.resolve(session),
    requireSession: async () => {
      if (!session) {
        const { AppError } = await import("@/lib/errors");
        throw new AppError("UNAUTHENTICATED", "Sign in to continue");
      }
      return session;
    },
  },
}));

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
}));

let slotAllowed = true;
vi.mock(import("@/lib/rate-limit"), async (importOriginal) => ({
  ...(await importOriginal()),
  takeUserSlot: () => ({ allowed: slotAllowed, retryAfterSeconds: slotAllowed ? 0 : 30 }),
}));

import { POST } from "@/app/api/edit-sessions/release/route";
import { editSessionHeartbeatAction } from "../actions";
import {
  EDIT_SESSION_ENTITIES,
  EDIT_SESSION_ENTITY_NAMES,
  othersOn,
  RELEASE_URL,
  type LiveSessionRow,
} from "../schemas/edit-session";

const CLIENT = crypto.randomUUID();
const seen = new Date("2026-03-02T10:00:00Z");
const row = (over: Partial<LiveSessionRow>): LiveSessionRow => ({
  UserId: 4,
  DisplayName: "Ann Lee",
  Mode: "view",
  LastSeenUtc: seen,
  ...over,
});

describe("the editors that report presence", () => {
  it("name their record from one map", () => {
    expect(EDIT_SESSION_ENTITY_NAMES).toEqual(
      Object.values(EDIT_SESSION_ENTITIES).map((entity) => entity.name),
    );
    expect(EDIT_SESSION_ENTITY_NAMES).toEqual([
      "whiteboard",
      "bpmn-diagram",
      "note-tab",
      "meeting",
    ]);
  });

  it.each([
    ["src/modules/whiteboard/components/whiteboard-workspace.tsx", "whiteboard"],
    ["src/modules/bpmn/components/bpmn-workspace.tsx", "bpmnDiagram"],
    ["src/modules/notes/components/notebook/workspace.tsx", "notePage"],
    ["src/app/(app)/projects/[id]/meetings/[meetingId]/page.tsx", "meetingMinutes"],
  ])("%s takes its name from the map", (file, key) => {
    expect(readFileSync(file, "utf8")).toContain(`EDIT_SESSION_ENTITIES.${key}.name`);
  });
});

describe("who else is on the record", () => {
  it("leaves the reader out, lists each person once by name, editing if any tab is", () => {
    expect(
      othersOn(
        [
          row({ UserId: 7, DisplayName: "Me", Mode: "edit" }),
          row({ UserId: 5, DisplayName: "Bo Ek", Mode: "edit" }),
          row({ UserId: 4, Mode: "view" }),
          row({ UserId: 4, Mode: "edit" }),
          row({ UserId: 4, Mode: "view" }),
        ],
        7,
      ),
    ).toEqual([
      { userId: 4, name: "Ann Lee", mode: "edit" },
      { userId: 5, name: "Bo Ek", mode: "edit" },
    ]);
  });
});

describe("the heartbeat action", () => {
  beforeEach(() => {
    session = { userId: 7, username: "pm", role: "User" };
    execProc.mockReset();
  });

  it("calls its proc as the session's user and answers names only", async () => {
    execProc.mockResolvedValue([
      { UserId: 4, DisplayName: "Ann Lee", Mode: "edit", LastSeenUtc: seen, Email: "ann@x.test" },
      { UserId: 7, DisplayName: "Me", Mode: "view", LastSeenUtc: seen },
    ]);
    const result = await editSessionHeartbeatAction({
      entityName: "whiteboard",
      entityId: 3,
      clientId: CLIENT,
      mode: "view",
    });
    expect(execProc.mock.calls).toEqual([
      [
        "usp_EditSession_Heartbeat",
        { ActorUserId: 7, EntityName: "whiteboard", EntityId: 3, ClientId: CLIENT, Mode: "view" },
      ],
    ]);
    expect(result).toEqual({
      ok: true,
      data: { others: [{ userId: 4, name: "Ann Lee", mode: "edit" }] },
    });
    expect(JSON.stringify(result)).not.toContain("ann@x.test");
  });

  it.each([
    [
      "an unknown record kind",
      { entityName: "project", entityId: 3, clientId: CLIENT, mode: "view" },
    ],
    [
      "a client that is not a UUID",
      { entityName: "whiteboard", entityId: 3, clientId: "1", mode: "view" },
    ],
    ["another mode", { entityName: "whiteboard", entityId: 3, clientId: CLIENT, mode: "lock" }],
    [
      "another user's id",
      { entityName: "whiteboard", entityId: 3, clientId: CLIENT, mode: "view", userId: 9 },
    ],
  ])("refuses %s before any proc runs", async (_name, input) => {
    const result = await editSessionHeartbeatAction(input as never);
    expect(result.ok).toBe(false);
    expect(execProc).not.toHaveBeenCalled();
  });
});

describe("the release route", () => {
  const body = JSON.stringify({ entityName: "note-tab", entityId: 12, clientId: CLIENT });
  const request = (text: string, site = "same-origin") =>
    new Request(`http://localhost${RELEASE_URL}`, {
      method: "POST",
      body: text,
      headers: { "sec-fetch-site": site, "content-type": "text/plain;charset=UTF-8" },
    });
  const post = (text: string, site = "same-origin") => POST(request(text, site));
  const oversized = JSON.stringify({ ...JSON.parse(body), pad: "x".repeat(2000) });

  beforeEach(() => {
    session = { userId: 7, username: "pm", role: "User" };
    slotAllowed = true;
    execProc.mockReset();
    execProc.mockResolvedValue([]);
  });

  it("removes the caller's own session for the record and answers nothing", async () => {
    const response = await post(body);
    expect(response.status).toBe(204);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(execProc.mock.calls).toEqual([
      [
        "usp_EditSession_Release",
        { ActorUserId: 7, EntityName: "note-tab", EntityId: 12, ClientId: CLIENT },
      ],
    ]);
  });

  it("refuses another site", async () => {
    const response = await post(body, "cross-site");
    expect(response.status).toBe(403);
    expect(execProc).not.toHaveBeenCalled();
  });

  it("refuses without a session", async () => {
    session = null;
    expect((await post(body)).status).toBe(401);
    expect(execProc).not.toHaveBeenCalled();
  });

  it.each([
    ["no body", ""],
    ["text that is not JSON", "release"],
    ["a key it does not know", JSON.stringify({ ...JSON.parse(body), userId: 9 })],
    ["an unknown record kind", JSON.stringify({ ...JSON.parse(body), entityName: "project" })],
  ])("refuses %s", async (_name, text) => {
    const response = await post(text);
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(execProc).not.toHaveBeenCalled();
  });

  it("stops reading a body that streams past the limit", async () => {
    const encoded = new TextEncoder().encode(oversized);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = encoded.slice(sent, sent + 256);
        sent += chunk.byteLength;
        if (chunk.byteLength === 0) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const response = await POST(
      new Request(`http://localhost${RELEASE_URL}`, {
        method: "POST",
        body: stream,
        duplex: "half",
        headers: { "sec-fetch-site": "same-origin" },
      } as RequestInit),
    );
    expect(response.status).toBe(413);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(sent).toBeLessThan(encoded.byteLength);
    expect(execProc).not.toHaveBeenCalled();
  });

  it("refuses a declared length over the limit without reading the body", async () => {
    const req = request(oversized);
    req.headers.set("content-length", String(oversized.length));
    const response = await POST(req);
    expect(response.status).toBe(413);
    expect(req.bodyUsed).toBe(false);
    expect(execProc).not.toHaveBeenCalled();
  });

  it("spends a rate slot before it reads the body", async () => {
    slotAllowed = false;
    const req = request(body);
    const response = await POST(req);
    expect(response.status).toBe(429);
    expect(req.bodyUsed).toBe(false);
    expect(execProc).not.toHaveBeenCalled();
  });

  it("hides a failed release behind a bare 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    execProc.mockRejectedValue(new Error("socket hang up"));
    const response = await post(body);
    expect(response.status).toBe(500);
    expect(await response.text()).toBe("");
  });
});
