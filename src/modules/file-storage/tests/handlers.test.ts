import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, unlink, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Session } from "@/lib/auth/types";
import { AppError } from "@/lib/errors";
import { scanFile } from "@/lib/files/scan";
import { sniff, sniffFile, type ByteSource } from "@/lib/files/sniff";
import { storagePathOf, TEMP_DIR } from "@/lib/files/store";
import { messages } from "@/lib/messages";
import { handleDownload, type DownloadDeps } from "../handlers/download";
import { handleUpload, type UploadDeps } from "../handlers/upload";
import { ownerAcceptPolicy } from "../repository/owners";
import { MAX_UPLOAD_BYTES, NOTE_MAX_UPLOAD_BYTES, type AttachmentRow } from "../schemas/attachment";

const ORIGIN = "http://127.0.0.1:3000";
const PDF = Buffer.from("%PDF-1.7\nhello\n%%EOF\n");
const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00,
]);
const JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11,
  0x00, 0xff, 0xd9,
]);
const GIF87 = Buffer.from("GIF87a\x01\x00\x01\x00");
const GIF89 = Buffer.from("GIF89a\x01\x00\x01\x00");
const WEBP = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c,
  0x0e, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00,
]);
const WAV = Buffer.from("RIFF\x18\x00\x00\x00WAVEfmt ");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function bufferSource(buf: Buffer): ByteSource {
  return {
    size: buf.length,
    async read(offset, length) {
      return buf.subarray(offset, offset + length);
    },
  };
}

const row: AttachmentRow = {
  FileAttachmentId: 5,
  FileName: "Plan.pdf",
  ContentType: "application/pdf",
  SizeBytes: PDF.length,
  StorageLocation: null,
  CreatedAtUtc: new Date("2026-10-10T08:00:00Z"),
  CreatedByName: "Grace",
  RowVer: 9,
};

/** fileRoute has checked same-origin and the session (tests/session-and-wiring.test.ts). */
const user: Session = { userId: 7, username: "pm", role: "User" };

let root: string;
let deps: UploadDeps & {
  checkCanAdd: Mock<UploadDeps["checkCanAdd"]>;
  addFile: Mock<UploadDeps["addFile"]>;
};

const post = (request: Request, d: UploadDeps = deps) => handleUpload(request, user, d);

function upload(
  body: BodyInit | null,
  {
    query = "owner=daily-activity&ownerId=12&name=Plan.pdf",
    headers = {},
  }: { query?: string; headers?: Record<string, string> } = {},
) {
  return new Request(`${ORIGIN}/api/files?${query}`, {
    method: "POST",
    body,
    headers: {
      origin: ORIGIN,
      host: "127.0.0.1:3000",
      "sec-fetch-site": "same-origin",
      "content-type": "application/octet-stream",
      ...headers,
    },
    duplex: "half",
  } as RequestInit);
}

async function tempFiles() {
  return readdir(path.join(root, TEMP_DIR)).catch(() => []);
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "pm-handlers-"));
  await mkdir(path.join(root, TEMP_DIR));
  deps = {
    uploadsEnabled: () => true,
    uploadsRoot: () => Promise.resolve(root),
    quotaBytes: () => 1024 * 1024,
    minFreeBytes: () => 0,
    freeBytes: () => Promise.resolve(Number.MAX_SAFE_INTEGER),
    acceptPolicy: ownerAcceptPolicy,
    checkCanAdd: vi
      .fn<UploadDeps["checkCanAdd"]>()
      .mockResolvedValue({ ProjectId: 3, UsedBytes: 0 }),
    addFile: vi.fn<UploadDeps["addFile"]>().mockResolvedValue(row),
    sniff: sniffFile,
    scan: scanFile,
  };
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("POST /api/files (ADR-0026 §3)", () => {
  it("stores the bytes under their hash and records the attachment", async () => {
    const res = await post(upload(PDF), deps);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ ok: true, data: { FileAttachmentId: 5 } });
    expect(deps.checkCanAdd).toHaveBeenCalledWith("daily-activity", 12, 7);
    const hash = sha(PDF);
    expect(deps.addFile).toHaveBeenCalledWith(
      "daily-activity",
      12,
      {
        fileName: "Plan.pdf",
        contentType: "application/pdf",
        sizeBytes: PDF.length,
        sha256: hash,
        storagePath: storagePathOf(hash),
        inline: false,
      },
      1024 * 1024,
      7,
    );
    expect(await readdir(path.join(root, hash.slice(0, 2), hash.slice(2, 4)))).toEqual([hash]);
    expect(await tempFiles()).toEqual([]);
  });

  it("cleans the name from the query string", async () => {
    await post(
      upload(PDF, {
        query: `owner=daily-activity&ownerId=12&name=${encodeURIComponent("..\\a/b\r\n.pdf")}`,
      }),
      deps,
    );
    expect(deps.addFile.mock.calls[0]![2].fileName).toBe("..ab.pdf");
  });

  it("checks quota against actual streamed bytes when Content-Length is omitted", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(PDF);
        controller.close();
      },
    });
    const res = await post(upload(stream), {
      ...deps,
      quotaBytes: () => PDF.length - 1,
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ ok: false, error: { code: "QUOTA_EXCEEDED" } });
    expect(deps.addFile).not.toHaveBeenCalled();
    expect(await readdir(root)).toEqual([TEMP_DIR]);
  });

  it("deletes newly committed stored bytes when addFile fails (no 30-day orphan leak)", async () => {
    const hash = sha(PDF);
    deps.addFile.mockRejectedValue(new AppError("QUOTA_EXCEEDED", "full"));
    const res = await post(upload(PDF), deps);
    expect(res.status).toBe(422);
    expect(await readdir(path.join(root, hash.slice(0, 2), hash.slice(2, 4)))).toEqual([]);
    expect(await tempFiles()).toEqual([]);
  });

  it("preserves an already-stored deduped file when addFile fails", async () => {
    const hash = sha(PDF);
    const shardDir = path.join(root, hash.slice(0, 2), hash.slice(2, 4));
    await mkdir(shardDir, { recursive: true });
    await writeFile(path.join(shardDir, hash), PDF);

    deps.addFile.mockRejectedValue(new AppError("QUOTA_EXCEEDED", "full"));
    const res = await post(upload(PDF), deps);
    expect(res.status).toBe(422);
    expect(await readdir(shardDir)).toEqual([hash]);
  });

  it("does not delete a newly written blob when a concurrent deduping upload already succeeded", async () => {
    const hash = sha(PDF);
    const shardDir = path.join(root, hash.slice(0, 2), hash.slice(2, 4));
    let releaseFirstAdd!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirstAdd = resolve;
    });

    deps.addFile
      .mockImplementationOnce(async () => {
        await firstGate;
        throw new AppError("QUOTA_EXCEEDED", "full");
      })
      .mockResolvedValueOnce({ FileAttachmentId: 99 } as never);

    const first = post(upload(PDF), deps);
    await vi.waitFor(async () => {
      const files = await readdir(shardDir).catch(() => [] as string[]);
      expect(files).toEqual([hash]);
    });

    const secondRes = await post(upload(PDF), deps);
    expect(secondRes.status).toBe(201);

    releaseFirstAdd();
    const firstRes = await first;
    expect(firstRes.status).toBe(422);
    expect(await readdir(shardDir)).toEqual([hash]);
  });

  describe("the disk's free-space floor (ADR-0026 §6)", () => {
    const MB = 1024 * 1024;
    const floored = (free: number) => ({
      ...deps,
      minFreeBytes: () => 100 * MB,
      freeBytes: vi.fn<UploadDeps["freeBytes"]>().mockResolvedValue(free),
    });
    const declared = () => upload(PDF, { headers: { "content-length": String(PDF.length) } });

    it("refuses (507) before reading a byte when the upload would go below it", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const d = floored(100 * MB + PDF.length - 1);
      const res = await post(declared(), d);
      expect(res.status).toBe(507);
      expect(await res.json()).toMatchObject({
        error: { message: messages.attachments.errors.diskFull },
      });
      expect(d.freeBytes).toHaveBeenCalledWith(root);
      expect(deps.addFile).not.toHaveBeenCalled();
      expect(await tempFiles()).toEqual([]);
      warn.mockRestore();
    });

    it("lets it through when the upload leaves the floor free", async () => {
      const res = await post(declared(), floored(100 * MB + PDF.length));
      expect(res.status).toBe(201);
    });

    it("counts uploads still being received against the floor, until each one ends", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      // Both read the free space before either writes: room for one of them only.
      let release!: () => void;
      const bothAsked = new Promise<void>((resolve) => (release = resolve));
      let asked = 0;
      const d = {
        ...floored(100 * MB + PDF.length),
        freeBytes: vi.fn<UploadDeps["freeBytes"]>(async () => {
          if (++asked === 2) release();
          await bothAsked;
          return 100 * MB + PDF.length;
        }),
      };
      const statuses = (await Promise.all([post(declared(), d), post(declared(), d)])).map(
        (r) => r.status,
      );
      expect(statuses.sort()).toEqual([201, 507]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(`${PDF.length} reserved`));

      // Both ended (one stored, one refused): nothing is held any more.
      expect((await post(declared(), floored(100 * MB + PDF.length))).status).toBe(201);
      warn.mockRestore();
    });

    it("frees the reservation when the upload is refused after it", async () => {
      const refused = await post(declared(), {
        ...floored(100 * MB + PDF.length),
        scan: () => Promise.resolve({ clean: false, reason: "EICAR" }),
      });
      expect(refused.status).toBe(422);
      expect((await post(declared(), floored(100 * MB + PDF.length))).status).toBe(201);
    });

    it("re-checks freeBytes on ABA reservation release+reserve of equal size during statfs", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      let releaseA!: () => void;
      const gateA = new Promise<void>((resolve) => {
        releaseA = resolve;
      });
      let pullStartedA!: () => void;
      const pullingA = new Promise<void>((resolve) => {
        pullStartedA = resolve;
      });
      const streamA = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            pullStartedA();
            await gateA;
            controller.enqueue(PDF);
            controller.close();
          },
        },
        new CountQueuingStrategy({ highWaterMark: 0 }),
      );
      let sniffCalledA!: () => void;
      const sniffA = new Promise<void>((resolve) => {
        sniffCalledA = resolve;
      });
      const uploadA = post(upload(streamA, { headers: { "content-length": String(PDF.length) } }), {
        ...floored(100 * MB + 2 * PDF.length),
        sniff: async (filePath, fileName) => {
          sniffCalledA();
          return sniffFile(filePath, fileName);
        },
      });
      await pullingA;

      let releaseB!: () => void;
      const gateB = new Promise<void>((resolve) => {
        releaseB = resolve;
      });
      let freeStartedB!: () => void;
      const freeingB = new Promise<void>((resolve) => {
        freeStartedB = resolve;
      });
      const freeBytesB = vi
        .fn<UploadDeps["freeBytes"]>()
        .mockImplementationOnce(async () => {
          freeStartedB();
          await gateB;
          return 100 * MB + 2 * PDF.length;
        })
        .mockResolvedValueOnce(100 * MB + PDF.length);
      const uploadB = post(declared(), {
        ...deps,
        minFreeBytes: () => 100 * MB,
        freeBytes: freeBytesB,
      });
      await freeingB;

      // Upload A finishes streaming (releases PDF.length, incrementing releaseSeq).
      releaseA();
      await sniffA;

      // Upload C starts and reserves PDF.length (reservedBytes returns to its prior value: ABA).
      let releaseC!: () => void;
      const gateC = new Promise<void>((resolve) => {
        releaseC = resolve;
      });
      let pullStartedC!: () => void;
      const pullingC = new Promise<void>((resolve) => {
        pullStartedC = resolve;
      });
      const streamC = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            pullStartedC();
            await gateC;
            controller.enqueue(PDF);
            controller.close();
          },
        },
        new CountQueuingStrategy({ highWaterMark: 0 }),
      );
      const uploadC = post(
        upload(streamC, { headers: { "content-length": String(PDF.length) } }),
        floored(100 * MB + PDF.length),
      );
      await pullingC;

      releaseB();
      const resB = await uploadB;
      expect(freeBytesB).toHaveBeenCalledTimes(2);
      expect(resB.status).toBe(507);

      releaseC();
      expect((await uploadA).status).toBe(201);
      expect((await uploadC).status).toBe(201);
      warn.mockRestore();
    });

    it("rejects malformed or negative Content-Length with 400", async () => {
      for (const bad of ["-5", "12.5", "abc", ""]) {
        const res = await post(upload(PDF, { headers: { "content-length": bad } }), deps);
        expect(res.status).toBe(400);
        expect(deps.checkCanAdd).not.toHaveBeenCalled();
      }
    });

    it("assumes the 25 MB cap for a body of unknown length", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(PDF);
          controller.close();
        },
      });
      const res = await post(upload(stream), floored(100 * MB + MAX_UPLOAD_BYTES - 1));
      expect(res.status).toBe(507);
      warn.mockRestore();
    });
  });

  it("answers 503 'not set up' when uploads are off, before any access check or byte (ADR-0026 §9)", async () => {
    const uploadsRoot = vi.fn();
    const res = await post(upload(PDF), {
      ...deps,
      uploadsEnabled: () => false,
      uploadsRoot,
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      ok: false,
      error: { message: messages.attachments.errors.notSetUp },
    });
    expect(deps.checkCanAdd).not.toHaveBeenCalled();
    expect(uploadsRoot).not.toHaveBeenCalled();
  });

  it.each([
    "owner=user&ownerId=12&name=a.pdf",
    "owner=daily-activity&ownerId=0&name=a.pdf",
    "owner=daily-activity&ownerId=abc&name=a.pdf",
    "owner=daily-activity&ownerId=12&name=%2F%2F",
    "owner=daily-activity&ownerId=12",
  ])("refuses the query %s", async (query) => {
    const res = await post(upload(PDF, { query }), deps);
    expect(res.status).toBe(400);
    expect(deps.checkCanAdd).not.toHaveBeenCalled();
  });

  it("refuses a declared size over 25 MB before reading anything", async () => {
    const res = await post(
      upload(PDF, { headers: { "content-length": String(MAX_UPLOAD_BYTES + 1) } }),
      deps,
    );
    expect(res.status).toBe(413);
    expect((await res.json()).error.message).toBe(messages.attachments.errors.tooLarge);
    expect(deps.checkCanAdd).not.toHaveBeenCalled();
  });

  it("stops a body that grows past 25 MB and keeps nothing", async () => {
    const chunk = Buffer.alloc(1024 * 1024);
    chunk.write("%PDF-");
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 30) controller.enqueue(chunk);
        else controller.close();
      },
    });
    const res = await post(upload(body), deps);
    expect(res.status).toBe(413);
    expect(sent).toBeLessThan(30);
    expect(deps.addFile).not.toHaveBeenCalled();
    expect(await tempFiles()).toEqual([]);
  });

  it("refuses an empty body", async () => {
    const res = await post(upload(Buffer.alloc(0)), deps);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toBe(messages.attachments.errors.empty);
  });

  it("answers 404 when the owner's pre-check refuses (a Viewer, another project)", async () => {
    deps.checkCanAdd.mockRejectedValue(new AppError("FORBIDDEN_ROW", "no"));
    const res = await post(upload(PDF), deps);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await tempFiles()).toEqual([]);
  });

  it("refuses early when the declared size cannot fit the quota", async () => {
    deps.checkCanAdd.mockResolvedValue({ ProjectId: 3, UsedBytes: 1024 * 1024 - 5 });
    const res = await post(
      upload(PDF, { headers: { "content-length": String(PDF.length) } }),
      deps,
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      error: { code: "QUOTA_EXCEEDED", message: messages.errors.QUOTA_EXCEEDED },
    });
    expect(deps.addFile).not.toHaveBeenCalled();
  });

  it("refuses early before temp allocation when Content-Length is omitted and quota is already full", async () => {
    deps.checkCanAdd.mockResolvedValue({ ProjectId: 3, UsedBytes: 1024 * 1024 });
    const uploadsRoot = vi.fn<UploadDeps["uploadsRoot"]>();
    let bodyRead = false;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          bodyRead = true;
          controller.enqueue(PDF);
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const res = await post(upload(stream), {
      ...deps,
      uploadsRoot,
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      error: { code: "QUOTA_EXCEEDED", message: messages.errors.QUOTA_EXCEEDED },
    });
    expect(bodyRead).toBe(false);
    expect(uploadsRoot).not.toHaveBeenCalled();
    expect(deps.addFile).not.toHaveBeenCalled();
    expect(await tempFiles()).toEqual([]);
  });

  it("passes on the proc's authoritative quota refusal", async () => {
    deps.addFile.mockRejectedValue(new AppError("QUOTA_EXCEEDED", "full"));
    const res = await post(upload(PDF), deps);
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("QUOTA_EXCEEDED");
  });

  it.each([
    ["a PDF named .docx", "name=Plan.docx", PDF],
    ["an HTML page", "name=page.html", Buffer.from("<script>alert(1)</script>")],
  ])("refuses %s (415) and keeps nothing", async (_l, name, body) => {
    const res = await post(
      upload(body, { query: `owner=daily-activity&ownerId=12&${name}` }),
      deps,
    );
    expect(res.status).toBe(415);
    expect((await res.json()).error.message).toBe(messages.attachments.errors.typeNotAllowed);
    expect(deps.addFile).not.toHaveBeenCalled();
    expect(await readdir(root)).toEqual([TEMP_DIR]);
    expect(await tempFiles()).toEqual([]);
  });

  it("refuses what the AV hook refuses", async () => {
    const res = await post(upload(PDF), {
      ...deps,
      scan: () => Promise.resolve({ clean: false, reason: "EICAR" }),
    });
    expect(res.status).toBe(422);
    expect(deps.addFile).not.toHaveBeenCalled();
    expect(await tempFiles()).toEqual([]);
  });

  it("hides unexpected failures behind INTERNAL", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    deps.addFile.mockRejectedValue(new Error("socket hang up"));
    const res = await post(upload(PDF), deps);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("socket");
    error.mockRestore();
  });

  describe("note image-only policy and daily-activity GIF/WebP/size contrast", () => {
    const noteUpload = (
      body: BodyInit | null,
      name: string,
      headers: Record<string, string> = {},
    ) => upload(body, { query: `owner=note&ownerId=42&name=${encodeURIComponent(name)}`, headers });

    it.each([
      ["PNG", "photo.png", PNG, "image/png"],
      ["JPEG", "photo.jpeg", JPEG, "image/jpeg"],
      ["JPG", "photo.jpg", JPEG, "image/jpeg"],
      ["GIF87a", "anim.gif", GIF87, "image/gif"],
      ["GIF89a", "anim.gif", GIF89, "image/gif"],
      ["WebP", "pic.webp", WEBP, "image/webp"],
    ])(
      "accepts %s for note (201) and ignores client Content-Type",
      async (_l, name, body, mime) => {
        const res = await post(noteUpload(body, name, { "content-type": "image/svg+xml" }), deps);
        expect(res.status).toBe(201);
        expect(deps.addFile).toHaveBeenCalledWith(
          "note",
          42,
          expect.objectContaining({ fileName: name, contentType: mime }),
          1024 * 1024,
          7,
        );
      },
    );

    it("accepts GIF and WebP for daily-activity (201)", async () => {
      for (const [name, body, mime] of [
        ["anim.gif", GIF89, "image/gif"],
        ["pic.webp", WEBP, "image/webp"],
      ] as const) {
        const res = await post(
          upload(body, { query: `owner=daily-activity&ownerId=12&name=${name}` }),
          deps,
        );
        expect(res.status).toBe(201);
        expect(deps.addFile).toHaveBeenLastCalledWith(
          "daily-activity",
          12,
          expect.objectContaining({ fileName: name, contentType: mime }),
          1024 * 1024,
          7,
        );
      }
    });

    it("accepts a note image of exactly 10 MB", async () => {
      const exact = Buffer.alloc(NOTE_MAX_UPLOAD_BYTES);
      PNG.copy(exact);
      const res = await post(
        noteUpload(exact, "exact.png", { "content-length": String(NOTE_MAX_UPLOAD_BYTES) }),
        { ...deps, quotaBytes: () => 50 * 1024 * 1024 },
      );
      expect(res.status).toBe(201);
      expect(deps.addFile).toHaveBeenCalledWith(
        "note",
        42,
        expect.objectContaining({ sizeBytes: NOTE_MAX_UPLOAD_BYTES, contentType: "image/png" }),
        50 * 1024 * 1024,
        7,
      );
    });

    it("refuses a note upload over 10 MB by declared Content-Length (413) with 10 MB copy", async () => {
      const res = await post(
        noteUpload(PNG, "big.png", { "content-length": String(NOTE_MAX_UPLOAD_BYTES + 1) }),
        deps,
      );
      expect(res.status).toBe(413);
      expect((await res.json()).error.message).toBe("This file is larger than 10 MB.");
      expect(deps.checkCanAdd).not.toHaveBeenCalled();
      expect(await tempFiles()).toEqual([]);
    });

    it("stops a chunked note body past 10 MB (413) with 10 MB copy and leaves nothing", async () => {
      const chunk = Buffer.alloc(1024 * 1024);
      PNG.copy(chunk);
      let sent = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent++ < 15) controller.enqueue(chunk);
          else controller.close();
        },
      });
      const res = await post(noteUpload(body, "stream.png"), {
        ...deps,
        quotaBytes: () => 50 * 1024 * 1024,
      });
      expect(res.status).toBe(413);
      expect((await res.json()).error.message).toBe("This file is larger than 10 MB.");
      expect(sent).toBeLessThan(15);
      expect(deps.addFile).not.toHaveBeenCalled();
      expect(await tempFiles()).toEqual([]);
    });

    it("reserves the 10 MB cap (not 25 MB) on disk floor checks for note uploads of unknown length", async () => {
      const MB = 1024 * 1024;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(PNG);
          controller.close();
        },
      });
      const res = await post(noteUpload(stream, "pic.png"), {
        ...deps,
        minFreeBytes: () => 100 * MB,
        freeBytes: () => Promise.resolve(100 * MB + NOTE_MAX_UPLOAD_BYTES),
      });
      expect(res.status).toBe(201);
    });

    it("allows > 10 MB <= 25 MB on daily-activity (both declared and chunked)", async () => {
      const overTenMb = NOTE_MAX_UPLOAD_BYTES + 1;
      const payload = Buffer.alloc(overTenMb, 0x20);
      Buffer.from("%PDF-1.7\n").copy(payload);
      Buffer.from("\n%%EOF\n").copy(payload, payload.length - 7);
      const res = await post(
        upload(payload, {
          query: "owner=daily-activity&ownerId=12&name=Large.pdf",
          headers: { "content-length": String(overTenMb) },
        }),
        { ...deps, quotaBytes: () => 50 * 1024 * 1024 },
      );
      expect(res.status).toBe(201);
      expect(deps.addFile).toHaveBeenCalledWith(
        "daily-activity",
        12,
        expect.objectContaining({ sizeBytes: overTenMb, contentType: "application/pdf" }),
        50 * 1024 * 1024,
        7,
      );
    });

    it.each([
      ["SVG renamed .png", "vector.png", SVG],
      ["BOM SVG renamed .png", "bom.png", Buffer.from("\ufeff<svg></svg>")],
      ["whitespace SVG renamed .gif", "ws.gif", Buffer.from("  \n\t<svg></svg>")],
      ["XML SVG renamed .webp", "xml.webp", Buffer.from('<?xml version="1.0"?><svg/>')],
      ["PDF on note (.pdf)", "Plan.pdf", PDF],
      ["PDF renamed .png", "fake.png", PDF],
      ["Word doc on note", "Doc.docx", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14])],
      ["text file on note", "plain.txt", Buffer.from("hello")],
      ["HTML renamed .gif", "xss.gif", Buffer.from("<script>alert(1)</script>")],
      ["ZIP renamed .webp", "archive.webp", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00])],
      ["WAV RIFF renamed .webp", "audio.webp", WAV],
      ["truncated RIFF renamed .webp", "short.webp", Buffer.from("RIFF1234WE")],
    ])("refuses %s on note (415) and keeps nothing", async (_l, name, body) => {
      const { imagesOnly, notAPicture } = messages.attachments.errors;
      const expected = /\.(png|jpe?g|gif|webp)$/.test(name) ? notAPicture : imagesOnly;
      const res = await post(noteUpload(body, name, { "content-type": "image/png" }), deps);
      expect(res.status).toBe(415);
      expect((await res.json()).error.message).toBe(expected);
      expect(deps.addFile).not.toHaveBeenCalled();
      expect(await readdir(root)).toEqual([TEMP_DIR]);
      expect(await tempFiles()).toEqual([]);
    });

    it("refuses raw SVG on note (415), naming SVG", async () => {
      const res = await post(noteUpload(SVG, "vector.svg"), deps);
      expect(res.status).toBe(415);
      expect((await res.json()).error.message).toBe(messages.attachments.errors.svgNotAllowed);
      expect(deps.addFile).not.toHaveBeenCalled();
    });

    it("refuses a sniffed non-image MIME type even when extension is .png", async () => {
      const res = await post(noteUpload(PNG, "tricky.png"), {
        ...deps,
        sniff: () => Promise.resolve({ ok: true, contentType: "application/pdf" }),
      });
      expect(res.status).toBe(415);
      expect((await res.json()).error.message).toBe(messages.attachments.errors.imagesOnly);
      expect(deps.addFile).not.toHaveBeenCalled();
      expect(await tempFiles()).toEqual([]);
    });

    it.each([
      ["a Viewer on note", new AppError("FORBIDDEN_ROW", "viewer")],
      ["a non-member on another project's note", new AppError("NOT_FOUND", "no access")],
    ])(
      "returns 404 (not 403) when %s attempts to upload to note without reading body",
      async (_l, err) => {
        deps.checkCanAdd.mockRejectedValue(err);
        const uploadsRoot = vi.fn<UploadDeps["uploadsRoot"]>();
        const sniffMock = vi.fn<UploadDeps["sniff"]>();
        let bodyRead = false;
        const body = new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              bodyRead = true;
              controller.enqueue(PNG);
              controller.close();
            },
          },
          { highWaterMark: 0 },
        );
        const res = await post(noteUpload(body, "pic.png"), {
          ...deps,
          uploadsRoot,
          sniff: sniffMock,
        });
        expect(res.status).toBe(404);
        expect(await res.json()).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
        expect(bodyRead).toBe(false);
        expect(uploadsRoot).not.toHaveBeenCalled();
        expect(sniffMock).not.toHaveBeenCalled();
        expect(deps.addFile).not.toHaveBeenCalled();
        expect(await tempFiles()).toEqual([]);
      },
    );

    it("sanitizes path traversal and CRLF in note upload file names", async () => {
      await post(noteUpload(PNG, "..\\..\\evil\r\n.png"), deps);
      expect(deps.addFile.mock.calls[0]![2].fileName).toBe("....evil.png");
    });
  });
});

describe("sniff magic bytes (GIF, WebP, SVG & polyglot guards)", () => {
  it.each([
    ["GIF87a", GIF87, "a.gif", "image/gif"],
    ["GIF89a", GIF89, "b.GIF", "image/gif"],
    ["WebP", WEBP, "c.webp", "image/webp"],
    ["PNG", PNG, "d.png", "image/png"],
    ["JPEG", JPEG, "e.jpg", "image/jpeg"],
  ])("accepts %s when extension matches", async (_l, buf, name, expected) => {
    expect(await sniff(bufferSource(buf), name)).toEqual({ ok: true, contentType: expected });
  });

  it.each([
    ["GIF89a as .png", GIF89, "fake.png"],
    ["WebP as .gif", WEBP, "fake.gif"],
    ["PNG as .webp", PNG, "fake.webp"],
    ["WAV RIFF as .webp", WAV, "wav.webp"],
    ["truncated RIFF (<12 bytes) as .webp", Buffer.from("RIFF1234WEB"), "trunc.webp"],
    ["raw SVG as .png", SVG, "x.png"],
    ["XML SVG as .webp", Buffer.from('<?xml version="1.0"?><svg/>'), "x.webp"],
    ["SVG as .svg", SVG, "x.svg"],
  ])("refuses %s", async (_l, buf, name) => {
    expect(await sniff(bufferSource(buf), name)).toEqual({ ok: false, reason: "type" });
  });
});

describe("GET /api/files/<id> (ADR-0026 §3)", () => {
  const hash = sha(PDF);
  let getFile: Mock<DownloadDeps["getFile"]>;
  let downloadDeps: DownloadDeps;

  beforeEach(async () => {
    const dir = path.join(root, hash.slice(0, 2), hash.slice(2, 4));
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, hash), PDF);
    getFile = vi.fn<DownloadDeps["getFile"]>().mockResolvedValue({
      FileAttachmentId: 5,
      FileName: "Procès-verbal.pdf",
      ContentType: "application/pdf",
      SizeBytes: PDF.length,
      Sha256: hash,
      StoragePath: storagePathOf(hash),
      StorageLocation: null,
    });
    downloadDeps = {
      storedFilesRoot: () => root,
      getFile,
    };
  });

  const get = (id: string, owner = "daily-activity") =>
    handleDownload(new Request(`${ORIGIN}/api/files/${id}?owner=${owner}`), user, id, downloadDeps);

  it("streams the bytes as a sandboxed, uncached download", async () => {
    const res = await get("5");
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(PDF)).toBe(true);
    expect(getFile).toHaveBeenCalledWith("daily-activity", 5, 7);
    expect(res.headers.get("content-disposition")).toBe(
      "attachment; filename=\"Proc_s-verbal.pdf\"; filename*=UTF-8''Proc%C3%A8s-verbal.pdf",
    );
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-length")).toBe(String(PDF.length));
    expect(res.headers.get("accept-ranges")).toBe("none");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(res.headers.get("content-security-policy")).toBe(
      "default-src 'none'; frame-ancestors 'none'; sandbox",
    );
  });

  it.each([
    ["NOT_FOUND", new AppError("NOT_FOUND", "x")],
    ["FORBIDDEN_ROW", new AppError("FORBIDDEN_ROW", "x")],
  ])("answers the same 404 for %s", async (_l, err) => {
    getFile.mockRejectedValue(err);
    const res = await get("5");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  });

  it.each([
    ["an unknown owner", "5", "user"],
    ["a bad id", "abc", "daily-activity"],
    ["a negative id", "-1", "daily-activity"],
  ])("answers 404 for %s without asking the database", async (_l, id, owner) => {
    expect((await get(id, owner)).status).toBe(404);
    expect(getFile).not.toHaveBeenCalled();
  });

  it("answers 404 for a location (no bytes)", async () => {
    getFile.mockResolvedValue({
      FileAttachmentId: 6,
      FileName: "Contract",
      ContentType: null,
      SizeBytes: null,
      Sha256: null,
      StoragePath: null,
      StorageLocation: "Drawer 3",
    });
    expect((await get("6")).status).toBe(404);
  });

  it("answers 404 (and logs) when the bytes are gone from disk", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await unlink(path.join(root, hash.slice(0, 2), hash.slice(2, 4), hash));
    expect((await get("5")).status).toBe(404);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("answers 404 (and logs) when the stored file is not the recorded size", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await writeFile(path.join(root, hash.slice(0, 2), hash.slice(2, 4), hash), "replaced");
    expect((await get("5")).status).toBe(404);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("never delivers all the bytes of a same-size file whose hash is wrong", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const tampered = Buffer.from(PDF);
    tampered[tampered.length - 2] = 0x21; // same size, other bytes
    await writeFile(path.join(root, hash.slice(0, 2), hash.slice(2, 4), hash), tampered);
    const res = await get("5");
    expect(res.status).toBe(200);
    await expect(res.arrayBuffer()).rejects.toThrow();
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(expect.stringContaining("stored bytes changed")),
    );
    error.mockRestore();
  });

  it("never serves a path the database did not shape as a hash path", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    getFile.mockResolvedValue({
      FileAttachmentId: 5,
      FileName: "x",
      ContentType: "application/pdf",
      SizeBytes: 1,
      Sha256: hash,
      StoragePath: "../../etc/passwd",
      StorageLocation: null,
    });
    expect((await get("5")).status).toBe(404);
    error.mockRestore();
  });

  it("hides unexpected database failures behind INTERNAL", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    getFile.mockRejectedValue(new Error("pool closed"));
    const res = await get("5");
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("pool");
    error.mockRestore();
  });

  it("answers HEAD without streaming bytes and rejects StoragePath/Sha256 mismatch", async () => {
    const headReq = new Request(`${ORIGIN}/api/files/5?owner=daily-activity`, { method: "HEAD" });
    const headRes = await handleDownload(headReq, user, "5", downloadDeps);
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("content-length")).toBe(String(PDF.length));
    expect(headRes.headers.get("accept-ranges")).toBe("none");
    expect(await headRes.arrayBuffer()).toHaveProperty("byteLength", 0);

    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    getFile.mockResolvedValue({
      FileAttachmentId: 5,
      FileName: "x.pdf",
      ContentType: "application/pdf",
      SizeBytes: PDF.length,
      Sha256: "0".repeat(64),
      StoragePath: storagePathOf(hash),
      StorageLocation: null,
    });
    expect((await get("5")).status).toBe(404);
    error.mockRestore();
  });

  it("refuses truncated uploads when Content-Length exceeds received bytes, and rejects duplicate params", async () => {
    const trunc = await post(
      upload(PDF, { headers: { "content-length": String(PDF.length + 5) } }),
      deps,
    );
    expect(trunc.status).toBe(400);
    expect(deps.addFile).not.toHaveBeenCalled();

    const dup = await post(
      upload(PDF, { query: "owner=daily-activity&owner=note&ownerId=12&name=Plan.pdf" }),
      deps,
    );
    expect(dup.status).toBe(400);
  });

  it("rejects chunked upload immediately before reading body when quota is already full", async () => {
    const pulled = vi.fn();
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          pulled();
          c.enqueue(PDF);
          c.close();
        },
      },
      new CountQueuingStrategy({ highWaterMark: 0 }),
    );
    deps.checkCanAdd.mockResolvedValue({ ProjectId: 3, UsedBytes: 1024 * 1024 });
    const res = await post(upload(stream), deps);
    expect(res.status).toBe(422);
    expect(pulled).not.toHaveBeenCalled();
  });
});

describe("pasted pictures", () => {
  it("refuses a document sent as a picture in the text, which would be hidden", async () => {
    const response = await post(
      upload(PDF, { query: "owner=daily-activity&ownerId=12&name=Plan.pdf&inline=1" }),
    );
    expect(response.status).toBe(415);
    expect(deps.addFile).not.toHaveBeenCalled();
  });

  it("refuses non-image downloads requested via ?inline=1 or Sec-Fetch-Dest: image while allowing images", async () => {
    const pdfHash = sha(PDF);
    const pdfDir = path.join(root, pdfHash.slice(0, 2), pdfHash.slice(2, 4));
    await mkdir(pdfDir, { recursive: true });
    await writeFile(path.join(pdfDir, pdfHash), PDF);

    const pngHash = sha(PNG);
    const pngDir = path.join(root, pngHash.slice(0, 2), pngHash.slice(2, 4));
    await mkdir(pngDir, { recursive: true });
    await writeFile(path.join(pngDir, pngHash), PNG);

    const getFile = vi.fn<DownloadDeps["getFile"]>().mockResolvedValue({
      FileAttachmentId: 5,
      FileName: "Plan.pdf",
      ContentType: "application/pdf",
      SizeBytes: PDF.length,
      Sha256: pdfHash,
      StoragePath: storagePathOf(pdfHash),
      StorageLocation: null,
    });
    const dDeps: DownloadDeps = { storedFilesRoot: () => root, getFile };

    const inlinePdf = await handleDownload(
      new Request(`${ORIGIN}/api/files/5?owner=daily-activity&inline=1`),
      user,
      "5",
      dDeps,
    );
    expect(inlinePdf.status).toBe(404);

    const imgDestPdf = await handleDownload(
      new Request(`${ORIGIN}/api/files/5?owner=daily-activity`, {
        headers: { "sec-fetch-dest": "image" },
      }),
      user,
      "5",
      dDeps,
    );
    expect(imgDestPdf.status).toBe(404);

    getFile.mockResolvedValue({
      FileAttachmentId: 6,
      FileName: "shot.png",
      ContentType: "image/png",
      SizeBytes: PNG.length,
      Sha256: pngHash,
      StoragePath: storagePathOf(pngHash),
      StorageLocation: null,
    });
    const inlinePng = await handleDownload(
      new Request(`${ORIGIN}/api/files/6?owner=daily-activity&inline=1`),
      user,
      "6",
      dDeps,
    );
    expect(inlinePng.status).toBe(200);
    expect(Buffer.from(await inlinePng.arrayBuffer()).equals(PNG)).toBe(true);
  });
});
