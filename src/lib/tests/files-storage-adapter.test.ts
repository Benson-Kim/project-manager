import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PosixStorageAdapter } from "../files/storage-adapter";
import { S3StorageAdapter, signS3Request } from "../files/s3-adapter";
import { storagePathOf, TEMP_DIR } from "../files/store";

let root: string;
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "pm-adapter-"));
  await mkdir(path.join(root, TEMP_DIR));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("PosixStorageAdapter & S3StorageAdapter (offline)", () => {
  it("commits, reads, heads, and removes blobs via PosixStorageAdapter", async () => {
    const adapter = new PosixStorageAdapter(
      async () => root,
      () => root,
    );
    const data = Buffer.from("adapter payload");
    const digest = sha(data);
    const tempPath = path.join(root, TEMP_DIR, "u1");
    await writeFile(tempPath, data);

    const commit = await adapter.commitFromTemp({ tempPath, sha256: digest, size: data.length });
    commit.markPersisted?.();
    await commit.release();

    expect(await adapter.headStored(commit.storagePath, digest, data.length)).toEqual({
      size: data.length,
    });
    const opened = await adapter.openRead(commit.storagePath, digest, data.length);
    const readBuf = Buffer.from(await new Response(opened.stream).arrayBuffer());
    expect(readBuf).toEqual(data);

    await adapter.remove(commit.storagePath);
    await expect(adapter.headStored(commit.storagePath, digest, data.length)).rejects.toThrow();
  });

  it("signs S3 requests with AWS4-HMAC-SHA256 and gates reads by GuardDuty tag", async () => {
    const signed = signS3Request({
      method: "PUT",
      url: new URL("https://bucket.s3.us-east-1.amazonaws.com/attachments/a.pdf"),
      region: "us-east-1",
      headers: { "x-amz-server-side-encryption": "aws:kms" },
      payloadHash: sha("abc"),
      credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret-key" },
      now: new Date("2026-12-09T10:00:00Z"),
    });
    expect(signed.Authorization).toContain(
      "AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261209/us-east-1/s3/aws4_request",
    );
    expect(signed["x-amz-date"]).toBe("20261209T100000Z");

    const data = Buffer.from("s3-object");
    const digest = sha(data);
    const sp = storagePathOf(digest);
    const tempPath = path.join(root, TEMP_DIR, "s3u1");
    await writeFile(tempPath, data);

    let tagStatus = "THREATS_FOUND";
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      const m = init?.method ?? "GET";
      calls.push(`${m} ${u}`);
      if (m === "HEAD") return new Response(null, { status: 404 });
      if (m === "PUT" && u.includes("/staging/")) {
        expect((init?.headers as Record<string, string>)["x-amz-server-side-encryption"]).toBe(
          "aws:kms",
        );
        expect(
          (init?.headers as Record<string, string>)[
            "x-amz-server-side-encryption-bucket-key-enabled"
          ],
        ).toBe("true");
        return new Response(null, { status: 200 });
      }
      if (m === "PUT") return new Response(null, { status: 200 });
      if (m === "DELETE") return new Response(null, { status: 204 });
      if (m === "GET" && u.endsWith("?tagging")) {
        return new Response(
          `<Tagging><TagSet><Tag><Key>GuardDutyMalwareScanStatus</Key><Value>${tagStatus}</Value></Tag></TagSet></Tagging>`,
          { status: 200 },
        );
      }
      return new Response(data, {
        status: 200,
        headers: { "content-length": String(data.length) },
      });
    });

    const s3 = new S3StorageAdapter({
      bucket: "mod-attachments",
      region: "us-east-1",
      kmsKeyId: "arn:aws:kms:us-east-1:111122223333:key/abc",
      requireGuardDutyClean: true,
      credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret" },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const commit = await s3.commitFromTemp(
      { tempPath, sha256: digest, size: data.length },
      "application/pdf",
    );
    commit.markPersisted?.();
    await commit.release();
    expect(calls.some((c) => c.startsWith("PUT") && c.includes("/staging/"))).toBe(true);
    expect(calls.some((c) => c.startsWith("DELETE") && c.includes("/staging/"))).toBe(true);

    await expect(s3.openRead(sp, digest, data.length)).rejects.toThrow();
    tagStatus = "NO_THREATS_FOUND";
    const read = await s3.openRead(sp, digest, data.length);
    expect(Buffer.from(await new Response(read.stream).arrayBuffer())).toEqual(data);
  });

  it("sorts query params by code-point order, RFC 3986 encodes special chars, and cancels unread streams on size mismatch", async () => {
    const signedA = signS3Request({
      method: "GET",
      url: new URL("https://bucket.s3.us-east-1.amazonaws.com/k?a=1&Z=2&x=!'()*"),
      region: "us-east-1",
      headers: {},
      payloadHash: sha(""),
      credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret-key" },
      now: new Date("2026-12-09T10:00:00Z"),
    });
    const signedB = signS3Request({
      method: "GET",
      url: new URL("https://bucket.s3.us-east-1.amazonaws.com/k?Z=2&a=1&x=%21%27%28%29%2A"),
      region: "us-east-1",
      headers: {},
      payloadHash: sha(""),
      credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret-key" },
      now: new Date("2026-12-09T10:00:00Z"),
    });
    // Canonical query matches pre-sorted RFC3986 form (code-point: Z < a < x).
    expect(signedA.Authorization).toBe(signedB.Authorization);

    const data = Buffer.from("mismatch");
    const digest = sha(data);
    const sp = storagePathOf(digest);
    const cancelSpy = vi.fn(async () => undefined);
    const fakeBody = { cancel: cancelSpy } as unknown as ReadableStream<Uint8Array>;
    const s3 = new S3StorageAdapter({
      bucket: "mod-attachments",
      region: "us-east-1",
      credentials: { accessKeyId: "AKIAEXAMPLE", secretAccessKey: "secret" },
      fetchImpl: (async () =>
        ({
          ok: true,
          status: 200,
          headers: new Headers({ "content-length": "999" }),
          body: fakeBody,
        }) as unknown as Response) as typeof fetch,
    });
    await expect(s3.openRead(sp, digest, data.length)).rejects.toThrow();
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });
});
