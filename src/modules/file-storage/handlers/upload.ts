import type { Session } from "@/lib/auth/types";
import { AppError, type AppErrorCode } from "@/lib/errors";
import { extensionOf } from "@/lib/file-names";
import { json } from "@/lib/files/http";
import type { ScanResult } from "@/lib/files/scan";
import type { SniffResult } from "@/lib/files/sniff";
import {
  commitUploadTracked,
  discardUpload,
  receiveUpload,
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
 *
 * Order matters. fileRoute has already checked same-origin and the session.
 * Then: uploads on, query, owner accept policy, declared size, extension, the
 * OWNER's access pre-check, the disk's free-space floor — all before a single
 * byte of the body is read — then stream to a temp file (hash + owner's cap),
 * sniff, verify sniffed MIME against the owner's policy, scan, store under the
 * hash, and record it through the owner's AddFile proc (authoritative access
 * and quota). Server only; the route file wires the real dependencies.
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
 * Bytes promised to uploads that passed the free-space floor and are not stored
 * or dropped yet. Parallel uploads all read the same free space before any of
 * them writes, so each counts the others' promises against the floor. Bytes
 * already written are then counted twice, which errs on the side of refusing.
 * Kept in this server process, the only one writing the folder (one per Docker
 * container or desktop install).
 */
let reservedBytes = 0;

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

export async function handleUpload(
  request: Request,
  session: Session,
  deps: UploadDeps,
): Promise<Response> {
  if (!deps.uploadsEnabled()) return fail(503, "INTERNAL", messages.attachments.errors.notSetUp);

  const query = uploadQuerySchema.safeParse(
    Object.fromEntries(new URL(request.url).searchParams.entries()),
  );
  if (!query.success) return fail(400, "VALIDATION");
  const { owner, ownerId, name, inline } = query.data;
  const policy = deps.acceptPolicy(owner);
  const tooLargeMessage = messages.attachments.errors.tooLargeAt(uploadLimitLabel(policy.maxBytes));
  const typeNotAllowedMessage = isImageOnly(policy)
    ? messages.attachments.errors.imagesOnly
    : messages.attachments.errors.typeNotAllowed;

  const declared = Number(request.headers.get("content-length") ?? Number.NaN);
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
      // Only a positive whole size counts: a negative one would shrink everyone's reservation.
      const incoming = Number.isInteger(declared) && declared > 0 ? declared : policy.maxBytes;
      const free = await deps.freeBytes(root);
      // No await from this check to the reservation: a parallel upload sees it.
      if (free - reservedBytes - incoming < minFree) {
        console.warn(
          `[files.upload] refused: ${free} bytes free, ${reservedBytes} reserved, floor ${minFree}`,
        );
        return fail(507, "INTERNAL", messages.attachments.errors.diskFull);
      }
      reserved = incoming;
      reservedBytes += reserved;
    }
    pending = await receiveUpload(request.body, root, policy.maxBytes);

    const sniffed = await deps.sniff(pending.tempPath, name);
    if (!sniffed.ok) {
      if (sniffed.reason === "empty")
        return fail(400, "VALIDATION", messages.attachments.errors.empty);
      logRefusal("files", "unsupported-type");
      return fail(415, "VALIDATION", typeNotAllowedMessage);
    }
    if (!acceptsMimeType(policy, sniffed.contentType)) {
      logRefusal("files", "unsupported-type");
      return fail(415, "VALIDATION", typeNotAllowedMessage);
    }
    if (inline && !(IMAGE_MIME_TYPES as readonly string[]).includes(sniffed.contentType)) {
      logRefusal("files", "unsupported-type");
      return fail(415, "VALIDATION", messages.attachments.errors.imagesOnly);
    }
    if (quota.UsedBytes + pending.size > quotaBytes) {
      return fail(422, "QUOTA_EXCEEDED");
    }
    const scan = await deps.scan(pending.tempPath);
    if (!scan.clean) {
      console.warn(`[files.upload] scan refused a file: ${singleLine(scan.reason)}`);
      return fail(422, "VALIDATION", messages.attachments.errors.refused);
    }

    const committed = await commitUploadTracked(root, pending);
    const stored = pending;
    pending = null;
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
      // Only remove the newly created blob when no concurrent deduping upload touched it.
      if (committed.created) await committed.rollback();
      throw addErr;
    } finally {
      committed.release();
    }
  } catch (err) {
    if (err instanceof UploadTooLargeError) {
      return fail(413, "VALIDATION", tooLargeMessage);
    }
    if (err instanceof AppError) return failFromAppError(err);
    console.error("[files.upload] failed:", safeErrorMeta(err));
    return fail(500, "INTERNAL");
  } finally {
    reservedBytes -= reserved;
    if (pending) await discardUpload(pending);
  }
}
