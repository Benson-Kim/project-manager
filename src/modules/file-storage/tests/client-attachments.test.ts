import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));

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
  execProcTx: vi.fn(),
  withTransaction: vi.fn(),
}));
vi.mock("@/lib/files/sweep", () => ({ SWEEP_GRACE_DAYS: 30, sweepOrphanFiles: vi.fn() }));
vi.mock("@/lib/files/store", () => ({ uploadsRoot: () => Promise.resolve("/uploads") }));

import { uploadUrl } from "@/components/ui/attachments/upload-file";
import { listAttachmentsAction } from "../actions";
import { addFileAttachment } from "../repository/attachments";
import { ownerConfig } from "../repository/owners";

const row = {
  FileAttachmentId: 5,
  FileName: "Plan.pdf",
  ContentType: "application/pdf",
  SizeBytes: "10",
  StorageLocation: null,
  CreatedAtUtc: new Date("2026-12-10T08:00:00Z"),
  CreatedByName: "Grace",
  RowVer: "9",
};

const PLACES = [
  {
    owner: "board-card",
    ownerId: 11,
    list: "usp_BoardCard_ListFiles",
    add: "usp_BoardCard_AddFile",
    idParam: "BoardCardId",
    read: "boards:read",
    update: "boards:update",
    mount: "src/modules/boards/components/card-dialog.tsx",
    wiring:
      /<ClientRecordAttachments owner="board-card" ownerId=\{card\.BoardCardId\} canEdit=\{canEdit\} \/>/,
  },
  {
    owner: "key-deliverable",
    ownerId: 12,
    list: "usp_KeyDeliverable_ListFiles",
    add: "usp_KeyDeliverable_AddFile",
    idParam: "KeyDeliverableId",
    read: "key-deliverables:read",
    update: "key-deliverables:update",
    mount: "src/modules/key-deliverables/components/deliverables-view.tsx",
    wiring:
      /<ClientRecordAttachments\s+owner="key-deliverable"\s+ownerId=\{openDeliverable\.KeyDeliverableId\}\s+canEdit=\{canEdit\}\s+\/>/,
  },
] as const;

const PANEL = "src/modules/file-storage/components/client-record-attachments.tsx";
const source = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

beforeEach(() => {
  session = { userId: 7, username: "pm", role: "User" };
  execProc.mockReset();
});

describe.each(PLACES)("$owner attachments in a client sheet", (place) => {
  it("use the owner's own config: its procs, id parameter and permissions", () => {
    const config = ownerConfig(place.owner);
    expect(config.procs.list).toBe(place.list);
    expect(config.procs.add).toBe(place.add);
    expect(config.idParam).toBe(place.idParam);
    expect(config.permissions).toEqual({ read: place.read, update: place.update });
    expect(config.inlineFiles).toBeFalsy();
  });

  it("list through the owner's list proc with exactly its parameters", async () => {
    execProc.mockResolvedValue([row]);
    const result = await listAttachmentsAction({ owner: place.owner, ownerId: place.ownerId });
    expect(result).toMatchObject({ ok: true, data: { files: [{ FileAttachmentId: 5 }] } });
    expect(result.ok && typeof result.data.uploadsEnabled).toBe("boolean");
    expect(execProc).toHaveBeenCalledWith(place.list, {
      [place.idParam]: place.ownerId,
      ActorUserId: 7,
    });
  });

  it("never store a file as inline, whatever the upload asked", async () => {
    execProc.mockResolvedValue([row]);
    await addFileAttachment(
      place.owner,
      place.ownerId,
      {
        fileName: "Plan.pdf",
        contentType: "application/pdf",
        sizeBytes: 10,
        sha256: "a".repeat(64),
        storagePath: "ab/cd/file",
        inline: true,
      },
      1024,
      7,
    );
    const [proc, params] = execProc.mock.calls[0] as [string, Record<string, unknown>];
    expect(proc).toBe(place.add);
    expect(params).not.toHaveProperty("IsInline");
    expect(params[place.idParam]).toBe(place.ownerId);
  });

  it("upload through the shared path, which never asks for inline", () => {
    const url = uploadUrl(place.owner, place.ownerId, "Plan.pdf");
    expect(url).toBe(`/api/files?owner=${place.owner}&ownerId=${place.ownerId}&name=Plan.pdf`);
    expect(url).not.toContain("inline");
  });

  it("are mounted for a saved record with the right owner and the owner's edit right", () => {
    expect(source(place.mount)).toMatch(place.wiring);
  });
});

describe("the client attachment panel", () => {
  it("is the shared panel, reloading itself, with no second upload path", () => {
    const panel = source(PANEL);
    expect(panel).toMatch(/^"use client";/);
    expect(panel).toContain(
      'import { Attachments } from "@/components/ui/attachments/attachments";',
    );
    expect(panel).toContain('import { listAttachmentsAction } from "../actions";');
    expect(panel).toContain("reload={load}");
    expect(panel).not.toMatch(/inline|IsInline|uploadFile|fetch\(|XMLHttpRequest|\/api\/files/i);
    expect(panel).not.toMatch(/repository|@\/lib\/files/);
  });

  it("refuses an unknown owner, an extra field and a missing session before the database", async () => {
    expect(await listAttachmentsAction({ owner: "payroll", ownerId: 1 } as never)).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(
      await listAttachmentsAction({ owner: "board-card", ownerId: 1, inline: true } as never),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    session = null;
    expect(await listAttachmentsAction({ owner: "board-card", ownerId: 1 })).toMatchObject({
      ok: false,
      error: { code: "UNAUTHENTICATED" },
    });
    expect(execProc).not.toHaveBeenCalled();
  });

  it("reads while changes are paused, as every list action does", () => {
    const actions = source("src/modules/file-storage/actions/index.ts");
    const block = actions.slice(actions.indexOf("export const listAttachmentsAction"));
    expect(block).toMatch(
      /permission: \(input\) => ownerConfig\(input\.owner\)\.permissions\.read,\n\s+licence: "read",/,
    );
  });
});
