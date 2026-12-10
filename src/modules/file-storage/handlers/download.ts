import { constants } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { pipeline, Readable } from "node:stream";
import type { Session } from "@/lib/auth/types";
import { AppError } from "@/lib/errors";
import { downloadHeaders, json } from "@/lib/files/http";
import {
  assertNoSymlinkAncestors,
  openNoFollow,
  resolveStoredFile,
  storagePathOf,
  StoredFileChangedError,
  verifySha256,
} from "@/lib/files/store";
import { safeErrorMeta } from "@/lib/log";
import { messages } from "@/lib/messages";
import { logRefusal } from "@/lib/refusal-log";
import type { StoredFileRow } from "../repository/attachments";
import {
  downloadParamsSchema,
  IMAGE_MIME_TYPES,
  type AttachmentOwner,
} from "../schemas/attachment";

/**
 * GET / HEAD /api/files/<id>?owner=<owner> (ADR-0026 §3). fileRoute has already
 * checked the session; this does the owner's read check, then serves the
 * stored bytes as a download (or headers-only for HEAD without hashing 25 MiB).
 */
export interface DownloadDeps {
  /** Read-only: downloads keep working when uploads are off or the folder is read-only. */
  storedFilesRoot(): string;
  getFile(owner: AttachmentOwner, fileAttachmentId: number, actor: number): Promise<StoredFileRow>;
}

const notFound = () =>
  json({ ok: false, error: { code: "NOT_FOUND", message: messages.errors.NOT_FOUND } }, 404);

export async function handleDownload(
  request: Request,
  session: Session,
  id: string,
  deps: DownloadDeps,
): Promise<Response> {
  const searchParams = new URL(request.url).searchParams;
  const ownerValues = searchParams.getAll("owner");
  const inlineValues = searchParams.getAll("inline");
  if (ownerValues.length !== 1 || inlineValues.length > 1) return notFound();
  const params = downloadParamsSchema.safeParse({
    owner: ownerValues[0],
    id,
    inline: inlineValues[0],
  });
  if (!params.success) return notFound();

  let file: StoredFileRow;
  try {
    file = await deps.getFile(params.data.owner, params.data.id, session.userId);
  } catch (err) {
    if (err instanceof AppError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN_ROW")) {
      return notFound();
    }
    console.error("[files.download] failed:", safeErrorMeta(err));
    return json({ ok: false, error: { code: "INTERNAL", message: messages.errors.INTERNAL } }, 500);
  }
  if (!file.StoragePath || !file.ContentType || !file.Sha256) return notFound();
  const isImageRender =
    params.data.inline || request.headers.get("sec-fetch-dest")?.trim().toLowerCase() === "image";
  if (
    isImageRender &&
    !(IMAGE_MIME_TYPES as readonly string[]).includes(
      file.ContentType.split(";")[0]!.trim().toLowerCase(),
    )
  ) {
    logRefusal("files", "inline-non-image");
    return notFound();
  }
  const { FileAttachmentId: fileId, Sha256: sha256 } = file;

  let handle: FileHandle;
  let size: number;
  try {
    if (file.StoragePath !== storagePathOf(sha256)) {
      logRefusal("files", "storage-mismatch");
      throw new StoredFileChangedError();
    }
    const root = deps.storedFilesRoot();
    const [a, b] = file.StoragePath.split("/");
    await assertNoSymlinkAncestors(root, [a!, b!]);
    const absolute = resolveStoredFile(root, file.StoragePath);
    const opened = await openNoFollow(absolute, constants.O_RDONLY);
    handle = opened.handle;
    size = opened.size;
    if (file.SizeBytes !== null && size !== file.SizeBytes) {
      await handle.close().catch(() => undefined);
      throw new StoredFileChangedError();
    }
  } catch (err) {
    console.error(
      `[files.download] stored bytes missing or changed for attachment ${fileId}:`,
      safeErrorMeta(err),
    );
    return notFound();
  }

  const headers = downloadHeaders({ fileName: file.FileName, contentType: file.ContentType, size });
  if (request.method === "HEAD") {
    await handle.close().catch(() => undefined);
    return new Response(null, { status: 200, headers });
  }

  // Same size but other bytes: the stream fails before its last chunk (verifySha256).
  const verified = pipeline(handle.createReadStream(), verifySha256(sha256), (err) => {
    if (err instanceof StoredFileChangedError) {
      logRefusal("files", "tampered-bytes");
      console.error(`[files.download] stored bytes changed for attachment ${fileId}`);
    } else if (err) {
      logRefusal("files", "stream-error");
      console.error(`[files.download] stream failed for attachment ${fileId}:`, safeErrorMeta(err));
    }
  });
  const body = Readable.toWeb(verified) as ReadableStream<Uint8Array>;
  return new Response(body, { status: 200, headers });
}
