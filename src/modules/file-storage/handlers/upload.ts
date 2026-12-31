import { typeRefusal } from "@/lib/attachment-refusal";
import type { Session } from "@/lib/auth/types";
import { AppError, type AppErrorCode } from "@/lib/errors";
import { extensionOf } from "@/lib/file-names";
import { json } from "@/lib/files/http";
import type { ScanResult } from "@/lib/files/scan";
import type { SniffResult } from "@/lib/files/sniff";
import {
  commitUpload,
  discardUpload,
  receiveUpload,
  UploadAbortedError,
  UploadTimeoutError,
  UploadTooLargeError,
  type ReceivedUpload,
} from "@/lib/files/store";
import { messages } from "@/lib/messages";
import { errorMessage } from "@/lib/licence/messages";
import { safeErrorMeta, singleLine } from "@/lib/log";
import { logRefusal } from "@/lib/refusal-log";
import type { AttachmentQuota, StoredFileInput } from "../repository/attachments";
import {
  acceptsExtension,
  acceptsMimeType,
  IMAGE_EXTENSIONS,
  IMAGE_MIME_TYPES,
  isImageOnly,
  uploadLimitLabel,
  uploadQuerySchema,
  type AttachmentAcceptPolicy,
  type AttachmentOwner,
  type AttachmentRow,
} from "../schemas/attachment";

/**
 * POST /api/files?owner=<owner>&ownerId=<id>&name=<file name> — the body is
 * the file itself (ADR-0026 §3). Answers the ActionResult shape as JSON.
 */
export interface UploadDeps {
  /** False on a desktop PC whose uploads folder an administrator has not set up yet. */
  uploadsEnabled(): boolean;
  uploadsRoot(): Promise<string>;
  quotaBytes(): number;
  /** Free space an upload must leave on the uploads disk (0: no check). */
  minFreeBytes(): number;
  freeBytes(root: string): Promise<number>;
  acceptPolicy(owner: AttachmentOwner): AttachmentAcceptPolicy;
  checkCanAdd(owner: AttachmentOwner, ownerId: number, actor: number): Promise<AttachmentQuota>;
  addFile(
    owner: AttachmentOwner,
    ownerId: number,
    file: StoredFileInput,
    quotaBytes: number,
    actor: number,
  ): Promise<AttachmentRow>;
  sniff(filePath: string, fileName: string): Promise<SniffResult>;
  scan(filePath: string): Promise<ScanResult>;
}

/**
 * Bytes promised to uploads that passed the free-space floor and have not
 * finished streaming yet. Decremented as soon as receiveUpload completes (or
 * in finally on failure) so bytes already on disk are not double-counted.
 */
let reservedBytes = 0;
let releaseSeq = 0;

function releaseReservation(bytes: number): number {
  if (bytes <= 0) return 0;
  reservedBytes -= bytes;
  releaseSeq += 1;
  return 0;
}

function fail(status: number, code: AppErrorCode, message?: string): Response {
  return json({ ok: false, error: { code, message: message ?? errorMessage(code) } }, status);
}

/** Proc errors → HTTP. NOT_FOUND and FORBIDDEN_ROW look the same, so nothing leaks. */
export function failFromAppError(err: AppError): Response {
  switch (err.code) {
    case "NOT_FOUND":
    case "FORBIDDEN_ROW":
      return fail(404, "NOT_FOUND");
    case "QUOTA_EXCEEDED":
      return fail(422, "QUOTA_EXCEEDED");
    case "VALIDATION":
      return fail(400, "VALIDATION");
    case "CONFLICT":
      return fail(409, "CONFLICT");
    case "UNAUTHENTICATED":
      return fail(401, "UNAUTHENTICATED");
    case "FORBIDDEN":
      return fail(403, "FORBIDDEN");
    default:
      return fail(500, "INTERNAL");
  }
}

function parseUniqueQueryParams(searchParams: URLSearchParams): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [key, value] of searchParams.entries()) {
    if (Object.prototype.hasOwnProperty.call(out, key)) return null;
    out[key] = value;
  }
  return out;
}

export async function handleUpload(
  request: Request,
  session: Session,
  deps: UploadDeps,
): Promise<Response> {
  if (!deps.uploadsEnabled()) return fail(503, "INTERNAL", messages.attachments.errors.notSetUp);

  const rawParams = parseUniqueQueryParams(new URL(request.url).searchParams);
  if (!rawParams) {
    logRefusal("files", "duplicate-query");
    return fail(400, "VALIDATION");
  }
  const query = uploadQuerySchema.safeParse(rawParams);
  if (!query.success) return fail(400, "VALIDATION");
  const { owner, ownerId, name, inline } = query.data;
  const policy = deps.acceptPolicy(owner);
  const tooLargeMessage = messages.attachments.errors.tooLargeAt(uploadLimitLabel(policy.maxBytes));
  const typeNotAllowedMessage = typeRefusal(
    { name },
    isImageOnly(policy)
      ? messages.attachments.errors.imagesOnly
      : messages.attachments.errors.typeNotAllowed,
  );

  const rawLength = request.headers.get("content-length");
  let declared = Number.NaN;
  if (rawLength !== null) {
    const trimmed = rawLength.trim();
    if (!/^\d+$/.test(trimmed)) {
      logRefusal("files", "bad-content-length");
      return fail(400, "VALIDATION");
    }
    declared = Number(trimmed);
    if (!Number.isSafeInteger(declared)) {
      return fail(413, "VALIDATION", tooLargeMessage);
    }
  }
  if (declared > policy.maxBytes) {
    return fail(413, "VALIDATION", tooLargeMessage);
  }
  if (declared === 0 || !request.body) {
    return fail(400, "VALIDATION", messages.attachments.errors.empty);
  }
  if (!acceptsExtension(policy, extensionOf(name))) {
    logRefusal("files", "unsupported-type");
    return fail(415, "VALIDATION", typeNotAllowedMessage);
  }

  const quotaBytes = deps.quotaBytes();
  let pending: ReceivedUpload | null = null;
  let reserved = 0;
  try {
    const quota = await deps.checkCanAdd(owner, ownerId, session.userId);
    if (
      (Number.isFinite(declared) && quota.UsedBytes + declared > quotaBytes) ||
      (!Number.isFinite(declared) && quota.UsedBytes >= quotaBytes)
    ) {
      return fail(422, "QUOTA_EXCEEDED");
    }

    const root = await deps.uploadsRoot();
    const minFree = deps.minFreeBytes();
    if (minFree > 0) {
      const incoming = Number.isInteger(declared) && declared > 0 ? declared : policy.maxBytes;
      const seqBefore = releaseSeq;
      let free = await deps.freeBytes(root);
      if (releaseSeq !== seqBefore) {
        // An in-flight upload finished writing and released its reservation while statfs ran.
        free = await deps.freeBytes(root);
      }
      // Synchronous check and reservation update with no await in between.
      if (free - reservedBytes - incoming < minFree) {
        console.warn(
          `[files.upload] refused: ${free} bytes free, ${reservedBytes} reserved, floor ${minFree}`,
        );
        return fail(507, "INTERNAL", messages.attachments.errors.diskFull);
      }
      reserved = incoming;
      reservedBytes += reserved;
    }

    pending = await receiveUpload(request.body, root, policy.maxBytes, {
      signal: request.signal,
    });
    // Bytes are now on disk; release the pre-flight reservation before sniffing/scanning/DB.
    reserved = releaseReservation(reserved);

    if (Number.isFinite(declared) && pending.size !== declared) {
      logRefusal("files", "size-mismatch");
      return fail(400, "VALIDATION");
    }

    const sniffed = await deps.sniff(pending.tempPath, name);
    if (!sniffed.ok) {
      if (sniffed.reason === "empty")
        return fail(400, "VALIDATION", messages.attachments.errors.empty);
      logRefusal("files", "unsupported-type");
      const namedAsPicture = (IMAGE_EXTENSIONS as readonly string[]).includes(extensionOf(name));
      return fail(
        415,
        "VALIDATION",
        namedAsPicture ? messages.attachments.errors.notAPicture : typeNotAllowedMessage,
      );
    }
    const sniffedFile = { name, type: sniffed.contentType };
    if (!acceptsMimeType(policy, sniffed.contentType)) {
      logRefusal("files", "unsupported-type");
      return fail(415, "VALIDATION", typeRefusal(sniffedFile, typeNotAllowedMessage));
    }
    if (inline && !(IMAGE_MIME_TYPES as readonly string[]).includes(sniffed.contentType)) {
      logRefusal("files", "unsupported-type");
      const refusal = typeRefusal(sniffedFile, messages.attachments.errors.imagesOnly);
      return fail(415, "VALIDATION", refusal);
    }
    if (quota.UsedBytes + pending.size > quotaBytes) {
      return fail(422, "QUOTA_EXCEEDED");
    }
    const scan = await deps.scan(pending.tempPath);
    if (!scan.clean) {
      logRefusal("files", scan.unavailable ? "scan-unavailable" : "malware-detected");
      console.warn(`[files.upload] scan refused a file: ${singleLine(scan.reason)}`);
      return scan.unavailable
        ? fail(503, "INTERNAL", messages.attachments.errors.notChecked)
        : fail(422, "VALIDATION", messages.attachments.errors.refused);
    }

    const committed = await commitUpload(root, pending);
    const stored = pending;
    pending = null;
    let keep = true;
    try {
      const row = await deps.addFile(
        owner,
        ownerId,
        {
          fileName: name,
          contentType: sniffed.contentType,
          sizeBytes: stored.size,
          sha256: stored.sha256,
          storagePath: committed.storagePath,
          inline,
        },
        quotaBytes,
        session.userId,
      );
      return json({ ok: true, data: row }, 201);
    } catch (addErr) {
      // Any other failure may have come after the row was saved, so the file stays for the sweep.
      keep = !(addErr instanceof AppError && addErr.code !== "INTERNAL");
      throw addErr;
    } finally {
      await committed.settle(keep);
    }
  } catch (err) {
    if (err instanceof UploadTooLargeError) {
      return fail(413, "VALIDATION", tooLargeMessage);
    }
    if (err instanceof UploadTimeoutError) {
      logRefusal("files", "upload-timeout");
      return fail(408, "VALIDATION");
    }
    if (err instanceof UploadAbortedError) {
      logRefusal("files", "upload-aborted");
      return fail(400, "VALIDATION");
    }
    if ((err as NodeJS.ErrnoException)?.code === "ENOSPC") {
      logRefusal("files", "disk-full");
      return fail(507, "INTERNAL", messages.attachments.errors.diskFull);
    }
    if (err instanceof AppError) return failFromAppError(err);
    console.error("[files.upload] failed:", safeErrorMeta(err));
    return fail(500, "INTERNAL");
  } finally {
    reserved = releaseReservation(reserved);
    if (pending) await discardUpload(pending);
  }
}
