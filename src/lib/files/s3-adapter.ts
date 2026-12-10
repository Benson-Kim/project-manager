import { createHash, createHmac, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { pipeline, Readable } from "node:stream";
import type { StorageAdapter, StoredReadStream } from "./storage-adapter";
import {
  discardUpload,
  openNoFollow,
  storagePathOf,
  StoredFileChangedError,
  verifySha256,
  type ReceivedUpload,
  type TrackedCommit,
} from "./store";

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

export interface S3StorageConfig {
  bucket: string;
  region: string;
  prefix?: string;
  endpoint?: string;
  kmsKeyId?: string;
  requireGuardDutyClean?: boolean;
  credentials?: AwsCredentials | (() => Promise<AwsCredentials>);
  fetchImpl?: typeof fetch;
}

const GUARDDUTY_TAG_KEY = "GuardDutyMalwareScanStatus";
const GUARDDUTY_CLEAN_VALUE = "NO_THREATS_FOUND";

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeS3Path(key: string): string {
  return key
    .split("/")
    .map((seg) => encodeRfc3986(seg))
    .join("/");
}

/** Sign an S3 HTTP request using AWS Signature Version 4 (pure `node:crypto`). */
export function signS3Request(opts: {
  method: string;
  url: URL;
  region: string;
  headers: Record<string, string>;
  payloadHash: string;
  credentials: AwsCredentials;
  now?: Date;
}): Record<string, string> {
  const now = opts.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${opts.region}/s3/aws4_request`;

  const signedInput: Record<string, string> = {
    host: opts.url.host,
    "x-amz-content-sha256": opts.payloadHash,
    "x-amz-date": amzDate,
  };
  if (opts.credentials.sessionToken) {
    signedInput["x-amz-security-token"] = opts.credentials.sessionToken;
  }
  for (const [k, v] of Object.entries(opts.headers)) {
    signedInput[k.toLowerCase()] = v.trim();
  }

  const headerKeys = Object.keys(signedInput).sort();
  const canonicalHeaders = headerKeys.map((k) => `${k}:${signedInput[k]}\n`).join("");
  const signedHeaders = headerKeys.join(";");
  const canonicalQuery = [...opts.url.searchParams.entries()]
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
    .sort(([ka, va], [kb, vb]) => (ka < kb ? -1 : ka > kb ? 1 : va < vb ? -1 : va > vb ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");

  const canonicalRequest = [
    opts.method.toUpperCase(),
    opts.url.pathname,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    opts.payloadHash,
  ].join("\n");

  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const kDate = hmac(`AWS4${opts.credentials.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, opts.region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");

  return {
    ...signedInput,
    Authorization: `AWS4-HMAC-SHA256 Credential=${opts.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/**
 * Multi-node cloud attachment adapter backed by Amazon S3 General Purpose + SSE-KMS
 * (`BucketKeyEnabled`), two-phase `staging/` prefix promotion, and optional
 * GuardDuty Malware Protection for S3 tag gating (`NO_THREATS_FOUND`).
 */
export class S3StorageAdapter implements StorageAdapter {
  readonly kind = "s3" as const;
  private readonly prefix: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: S3StorageConfig) {
    const raw = (config.prefix ?? "attachments/").replace(/^\/+|\/+$/g, "");
    this.prefix = raw ? `${raw}/` : "";
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  private objectKey(storagePath: string): string {
    return `${this.prefix}${storagePath}`;
  }

  private stagingKey(sha256: string): string {
    return `${this.prefix}staging/${sha256}/${randomUUID()}`;
  }

  private urlFor(key: string, query?: string): URL {
    const base = this.config.endpoint
      ? new URL(this.config.endpoint)
      : new URL(`https://${this.config.bucket}.s3.${this.config.region}.amazonaws.com`);
    const pathPrefix = this.config.endpoint ? `/${encodeURIComponent(this.config.bucket)}` : "";
    const url = new URL(
      `${base.origin}${pathPrefix}/${encodeS3Path(key)}${query ? `?${query}` : ""}`,
    );
    return url;
  }

  private async resolveCredentials(): Promise<AwsCredentials> {
    if (typeof this.config.credentials === "function") return this.config.credentials();
    if (this.config.credentials) return this.config.credentials;
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID ?? "";
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY ?? "";
    const sessionToken = process.env.AWS_SESSION_TOKEN || undefined;
    if (!accessKeyId || !secretAccessKey) {
      throw new Error("AWS credentials are not configured for S3StorageAdapter");
    }
    return { accessKeyId, secretAccessKey, sessionToken };
  }

  private async send(
    method: string,
    key: string,
    {
      query,
      headers = {},
      body,
      payloadHash,
    }: {
      query?: string;
      headers?: Record<string, string>;
      body?: Buffer;
      payloadHash?: string;
    } = {},
  ): Promise<Response> {
    const url = this.urlFor(key, query);
    const hash = payloadHash ?? (body ? sha256Hex(body) : sha256Hex(""));
    const credentials = await this.resolveCredentials();
    const signed = signS3Request({
      method,
      url,
      region: this.config.region,
      headers,
      payloadHash: hash,
      credentials,
    });
    return this.fetchImpl(url.toString(), {
      method,
      headers: signed,
      body: body ? new Uint8Array(body) : undefined,
    });
  }

  private sseHeaders(): Record<string, string> {
    if (!this.config.kmsKeyId) {
      return { "x-amz-server-side-encryption": "AES256" };
    }
    return {
      "x-amz-server-side-encryption": "aws:kms",
      "x-amz-server-side-encryption-aws-kms-key-id": this.config.kmsKeyId,
      "x-amz-server-side-encryption-bucket-key-enabled": "true",
    };
  }

  async commitFromTemp(
    upload: ReceivedUpload,
    contentType = "application/octet-stream",
  ): Promise<TrackedCommit> {
    const storagePath = storagePathOf(upload.sha256);
    const destKey = this.objectKey(storagePath);

    // Check if canonical content-addressed object already exists (skip re-upload).
    const head = await this.send("HEAD", destKey);
    if (head.ok && Number(head.headers.get("content-length")) === upload.size) {
      await discardUpload(upload);
      return {
        storagePath,
        created: false,
        markPersisted: () => undefined,
        rollback: async () => undefined,
        release: async () => undefined,
      };
    }

    const { handle } = await openNoFollow(upload.tempPath, constants.O_RDONLY);
    let body: Buffer;
    try {
      body = await handle.readFile();
    } finally {
      await handle.close().catch(() => undefined);
    }

    const stageKey = this.stagingKey(upload.sha256);
    const putStage = await this.send("PUT", stageKey, {
      headers: { "content-type": contentType, ...this.sseHeaders() },
      body,
      payloadHash: upload.sha256,
    });
    if (!putStage.ok) {
      throw new Error(`S3 staging PUT failed (${putStage.status})`);
    }

    const copyRes = await this.send("PUT", destKey, {
      headers: {
        "x-amz-copy-source": `/${encodeURIComponent(this.config.bucket)}/${encodeS3Path(stageKey)}`,
        "x-amz-metadata-directive": "REPLACE",
        "content-type": contentType,
        ...this.sseHeaders(),
      },
    });
    await this.send("DELETE", stageKey).catch(() => undefined);
    if (!copyRes.ok) {
      throw new Error(`S3 promotion COPY failed (${copyRes.status})`);
    }

    await discardUpload(upload);
    return {
      storagePath,
      created: true,
      markPersisted: () => undefined,
      // Never blindly DELETE shared content-addressed S3 keys on rollback because another node
      // may concurrently dedupe onto the same hash; scheduled sweep / S3 lifecycle prunes orphans.
      rollback: async () => undefined,
      release: async () => undefined,
    };
  }

  private async assertGuardDutyClean(key: string): Promise<void> {
    if (!this.config.requireGuardDutyClean) return;
    const tagRes = await this.send("GET", key, { query: "tagging" });
    if (!tagRes.ok) throw new StoredFileChangedError();
    const xml = await tagRes.text();
    const pattern = new RegExp(
      `<Key>${GUARDDUTY_TAG_KEY}</Key>\\s*<Value>${GUARDDUTY_CLEAN_VALUE}</Value>`,
    );
    if (!pattern.test(xml)) throw new StoredFileChangedError();
  }

  async headStored(
    storagePath: string,
    expectedSha256: string,
    expectedSize: number | null,
  ): Promise<{ size: number }> {
    if (storagePath !== storagePathOf(expectedSha256)) throw new StoredFileChangedError();
    const key = this.objectKey(storagePath);
    const res = await this.send("HEAD", key);
    if (!res.ok) throw new StoredFileChangedError();
    const size = Number(res.headers.get("content-length"));
    if (!Number.isFinite(size) || (expectedSize !== null && size !== expectedSize)) {
      throw new StoredFileChangedError();
    }
    await this.assertGuardDutyClean(key);
    return { size };
  }

  async openRead(
    storagePath: string,
    expectedSha256: string,
    expectedSize: number | null,
    onHashMismatch?: (err: unknown) => void,
  ): Promise<StoredReadStream> {
    if (storagePath !== storagePathOf(expectedSha256)) throw new StoredFileChangedError();
    const key = this.objectKey(storagePath);
    await this.assertGuardDutyClean(key);
    const res = await this.send("GET", key);
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => undefined);
      throw new StoredFileChangedError();
    }
    const size = Number(res.headers.get("content-length") ?? expectedSize ?? 0);
    if (expectedSize !== null && size !== expectedSize) {
      await res.body.cancel().catch(() => undefined);
      throw new StoredFileChangedError();
    }
    const nodeStream = Readable.fromWeb(
      res.body as unknown as import("node:stream/web").ReadableStream<Uint8Array>,
    );
    const verified = pipeline(nodeStream, verifySha256(expectedSha256), (err) => {
      if (err) onHashMismatch?.(err);
    });
    return { size, stream: Readable.toWeb(verified) as ReadableStream<Uint8Array> };
  }

  async remove(storagePath: string): Promise<void> {
    await this.send("DELETE", this.objectKey(storagePath)).catch(() => undefined);
  }
}
