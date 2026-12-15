import { createHash, randomUUID } from "node:crypto";
import { constants, createWriteStream } from "node:fs";
import {
  access,
  lstat,
  mkdir,
  open,
  rename,
  statfs,
  unlink,
  type FileHandle,
} from "node:fs/promises";
import path from "node:path";
import { once } from "node:events";
import { Transform } from "node:stream";
import { finished } from "node:stream/promises";
import { getUploadsEnv, uploadsEnabled } from "@/lib/env";

/**
 * Attachment storage on disk (ADR-0026 §3, STANDARDS §4). Server only — kept
 * out of client bundles by src/tests/file-storage-boundaries.test.ts.
 *
 *   <root>/.tmp/<uuid>              an upload being received
 *   <root>/<h0h1>/<h2h3>/<sha256>   stored bytes, named by their hash
 *
 * Identical bytes share one stored file; SQL Server keeps the metadata.
 */

/**
 * Temp files live under the root so committing is a rename on one volume.
 * Every path.join(root, TEMP_DIR) carries turbopackIgnore: with `root` unknown
 * at build time, output tracing reads it as "<any folder>/.tmp" and copies such
 * folders from the build machine into the standalone server.
 */
export const TEMP_DIR = ".tmp";

const HASH = /^[0-9a-f]{64}$/;
const O_NOFOLLOW = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;

let checkedRoot: string | null = null;

/** Uploads are switched off here (UPLOADS_ENABLED=false, ADR-0026 §9). */
export class UploadsDisabledError extends Error {
  constructor() {
    super("Uploads are switched off on this installation");
    this.name = "UploadsDisabledError";
  }
}

export class UploadTooLargeError extends Error {
  constructor() {
    super("The upload is larger than the limit");
    this.name = "UploadTooLargeError";
  }
}

export class UploadTimeoutError extends Error {
  constructor(message = "The upload timed out") {
    super(message);
    this.name = "UploadTimeoutError";
  }
}

export class UploadAbortedError extends Error {
  constructor() {
    super("The upload was aborted");
    this.name = "UploadAbortedError";
  }
}

/**
 * Verify that `root` and every relative segment underneath it exist as real,
 * non-symlink/non-junction directories.
 */
export async function assertNoSymlinkAncestors(
  root: string,
  segments: readonly string[] = [],
  { allowMissing = false }: { allowMissing?: boolean } = {},
): Promise<void> {
  let current = root;
  const checks = [root, ...segments.map((seg) => (current = path.join(current, seg)))];
  for (const dir of checks) {
    try {
      const info = await lstat(dir);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new Error(`Refusing symbolic link or non-directory at ${dir}`);
      }
    } catch (err) {
      if (allowMissing && (err as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      throw err;
    }
  }
}

/**
 * Open a regular file without following symlinks/junctions, re-verifying `(dev, ino)`
 * on the open file descriptor against `lstat()`.
 */
export async function openNoFollow(
  filePath: string,
  flags: number = constants.O_RDONLY,
): Promise<{ handle: FileHandle; size: number }> {
  const linkStat = await lstat(filePath);
  if (linkStat.isSymbolicLink() || !linkStat.isFile()) {
    throw new Error(`Refusing symbolic link or non-file at ${filePath}`);
  }
  const handle = await open(filePath, flags | O_NOFOLLOW);
  try {
    const fdStat = await handle.stat();
    if (!fdStat.isFile() || fdStat.dev !== linkStat.dev || fdStat.ino !== linkStat.ino) {
      throw new Error(`File changed or linked during open at ${filePath}`);
    }
    return { handle, size: fdStat.size };
  } catch (err) {
    await handle.close().catch(() => undefined);
    throw err;
  }
}

/**
 * UPLOADS_DIR, created and checked writable on first use (not at build time).
 * Throws when the folder cannot be written: the handler logs it and answers 500.
 * Throws UploadsDisabledError when uploads are off, before touching any folder.
 */
export async function uploadsRoot(): Promise<string> {
  if (!uploadsEnabled()) throw new UploadsDisabledError();
  const root = getUploadsEnv().UPLOADS_DIR;
  if (checkedRoot === root) {
    await assertNoSymlinkAncestors(root, [TEMP_DIR]);
    return root;
  }
  await assertNoSymlinkAncestors(root, [TEMP_DIR], { allowMissing: true });
  await mkdir(path.join(/* turbopackIgnore: true */ root, TEMP_DIR), { recursive: true });
  await assertNoSymlinkAncestors(root, [TEMP_DIR]);
  await access(root, constants.W_OK);
  checkedRoot = root;
  return root;
}

/**
 * UPLOADS_DIR for reading stored files: neither created nor checked writable,
 * and still answered when uploads are switched off, so files stored earlier stay
 * downloadable from a read-only or switched-off uploads folder.
 */
export function storedFilesRoot(): string {
  return getUploadsEnv().UPLOADS_DIR;
}

/** Bytes this process may still write on the disk that holds `dir`. */
export async function freeBytes(dir: string): Promise<number> {
  const disk = await statfs(dir);
  return disk.bavail * disk.bsize;
}

/** The stored file's path relative to the root: "ab/cd/abcd…". */
export function storagePathOf(sha256: string): string {
  if (!HASH.test(sha256)) throw new Error("Not a SHA-256 hex digest");
  return `${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}`;
}

/**
 * The absolute path of a stored file. Accepts only the exact
 * "<h0h1>/<h2h3>/<hash>" shape (the database CHECK enforces the same), so no
 * stored value can point outside the root.
 */
export function resolveStoredFile(root: string, storagePath: string): string {
  const [a, b, hash, ...rest] = storagePath.split("/");
  if (rest.length > 0 || !hash || storagePathOf(hash) !== `${a}/${b}/${hash}`) {
    throw new Error("Not a storage path");
  }
  return path.join(root, a!, b!, hash);
}

export interface ReceivedUpload {
  tempPath: string;
  sha256: string;
  size: number;
}

export interface ReceiveUploadOptions {
  signal?: AbortSignal;
  idleTimeoutMs?: number;
  totalTimeoutMs?: number;
}

const DEFAULT_IDLE_TIMEOUT_MS = 30_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 300_000;

/**
 * Stream a request body into a temp file, hashing and counting as it goes.
 * Stops reading as soon as the body passes `maxBytes` (UploadTooLargeError),
 * times out, or aborts. Keeps an error listener on the WriteStream throughout.
 */
export async function receiveUpload(
  body: ReadableStream<Uint8Array>,
  root: string,
  maxBytes: number,
  options: ReceiveUploadOptions = {},
): Promise<ReceivedUpload> {
  await assertNoSymlinkAncestors(root, [TEMP_DIR]);
  const tempPath = path.join(/* turbopackIgnore: true */ root, TEMP_DIR, randomUUID());
  const out = createWriteStream(tempPath, { flags: "wx" });
  const hash = createHash("sha256");
  const reader = body.getReader();
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const totalTimeoutMs = options.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS;
  const signal = options.signal;

  let streamError: unknown = null;
  let onAbortWait: (() => void) | null = null;
  const onOutError = (err: unknown) => {
    if (streamError === null) streamError = err;
    onAbortWait?.();
  };
  out.on("error", onOutError);

  const startedAt = Date.now();
  let size = 0;

  const raceWithGuards = async <T>(work: Promise<T>): Promise<T> => {
    if (streamError !== null) throw streamError;
    if (signal?.aborted) throw new UploadAbortedError();

    const elapsed = Date.now() - startedAt;
    const remainingTotal = totalTimeoutMs - elapsed;
    if (remainingTotal <= 0)
      throw new UploadTimeoutError("The upload exceeded the total time limit");

    let idleTimer: NodeJS.Timeout | undefined;
    let totalTimer: NodeJS.Timeout | undefined;
    let signalHandler: (() => void) | undefined;

    try {
      return await new Promise<T>((resolve, reject) => {
        onAbortWait = () => {
          if (streamError !== null) reject(streamError);
        };
        if (signal) {
          signalHandler = () => reject(new UploadAbortedError());
          signal.addEventListener("abort", signalHandler, { once: true });
        }
        if (idleTimeoutMs > 0 && Number.isFinite(idleTimeoutMs)) {
          idleTimer = setTimeout(
            () => reject(new UploadTimeoutError("The upload stalled while reading")),
            idleTimeoutMs,
          );
        }
        if (totalTimeoutMs > 0 && Number.isFinite(totalTimeoutMs)) {
          totalTimer = setTimeout(
            () => reject(new UploadTimeoutError("The upload exceeded the total time limit")),
            remainingTotal,
          );
        }
        work.then(resolve, reject);
      });
    } finally {
      onAbortWait = null;
      if (idleTimer) clearTimeout(idleTimer);
      if (totalTimer) clearTimeout(totalTimer);
      if (signal && signalHandler) signal.removeEventListener("abort", signalHandler);
    }
  };

  try {
    await raceWithGuards(once(out, "open"));
    for (;;) {
      const { done, value } = await raceWithGuards(reader.read());
      if (done) break;
      if (streamError !== null) throw streamError;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new UploadTooLargeError();
      }
      hash.update(value);
      if (!out.write(value)) await raceWithGuards(once(out, "drain"));
      if (streamError !== null) throw streamError;
    }
    out.end();
    await raceWithGuards(once(out, "finish"));
    if (streamError !== null) throw streamError;
    return { tempPath, sha256: hash.digest("hex"), size };
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    out.destroy();
    await finished(out).catch(() => undefined);
    await unlink(tempPath).catch(() => undefined);
    throw err;
  } finally {
    out.off("error", onOutError);
    reader.releaseLock();
  }
}

const hashLocks = new Map<string, Promise<void>>();

async function withHashLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = hashLocks.get(key) ?? Promise.resolve();
  let releaseLock!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  const chained = previous.then(
    () => gate,
    () => gate,
  );
  hashLocks.set(key, chained);
  await previous.catch(() => undefined);
  try {
    return await fn();
  } finally {
    releaseLock();
    if (hashLocks.get(key) === chained) hashLocks.delete(key);
  }
}

interface CommitsInFlight {
  active: number;
  /** One of them put a file where there was none. */
  created: boolean;
  keep: boolean;
}

const commitsInFlight = new Map<string, CommitsInFlight>();

export interface CommittedUpload {
  storagePath: string;
  /**
   * Call once the attachment's row is saved or refused. With `keep` false the file is deleted, but
   * only if it is new and no other upload of the same bytes in this process kept it or is undecided.
   */
  settle: (keep: boolean) => Promise<void>;
}

const PLACE_ATTEMPTS = 4;

/**
 * The orphan sweep removes shard folders it finds empty, perhaps between this upload making its
 * folder and moving the file in. Each attempt makes the folder again.
 */
async function retryWhenFolderVanishes<T>(place: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await place();
    } catch (err) {
      const vanished = (err as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
      if (!vanished || attempt >= PLACE_ATTEMPTS) throw err;
    }
  }
}

/**
 * Put the upload at `dest`, or drop it when the same bytes are already there. Returns whether a file
 * was put in an empty place: one that was there, even damaged or unreadable, may belong to older
 * attachments, so only a new file may be deleted again.
 */
async function placeUpload(
  root: string,
  shard: readonly string[],
  dest: string,
  upload: ReceivedUpload,
): Promise<boolean> {
  await assertNoSymlinkAncestors(root, shard, { allowMissing: true });
  await mkdir(path.dirname(dest), { recursive: true });
  await assertNoSymlinkAncestors(root, shard);

  const wasEmpty = await isAbsent(dest);
  if (!(await reuseStored(dest, upload)).reusable) {
    try {
      await rename(upload.tempPath, dest);
      return wasEmpty;
    } catch (err) {
      const retry = await reuseStored(dest, upload);
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      const locked = code === "EACCES" || code === "EPERM";
      if (!retry.reusable && !(retry.existedValid && locked)) throw err;
    }
  }
  await discardUpload(upload);
  return false;
}

async function isAbsent(file: string): Promise<boolean> {
  try {
    await lstat(file);
    return false;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/** Move a received upload to its hash-named place. The caller must `settle` it. */
export async function commitUpload(root: string, upload: ReceivedUpload): Promise<CommittedUpload> {
  const storagePath = storagePathOf(upload.sha256);
  const dest = resolveStoredFile(root, storagePath);
  const shard = storagePath.split("/").slice(0, 2);
  const key = `${path.resolve(root)}\0${upload.sha256}`;

  return withHashLock(key, async () => {
    const commits = commitsInFlight.get(key) ?? { active: 0, created: false, keep: false };
    commitsInFlight.set(key, commits);
    commits.active++;
    const leave = async (keep: boolean) => {
      commits.keep ||= keep;
      commits.active--;
      if (commits.active > 0) return;
      commitsInFlight.delete(key);
      if (commits.created && !commits.keep) await removeStoredFile(root, storagePath);
    };

    try {
      const created = await retryWhenFolderVanishes(() => placeUpload(root, shard, dest, upload));
      commits.created ||= created;
    } catch (err) {
      await leave(false);
      throw err;
    }
    let settled = false;
    return {
      storagePath,
      settle: async (keep) => {
        if (settled) return;
        settled = true;
        await withHashLock(key, () => leave(keep));
      },
    };
  });
}

/** Remove a newly committed stored file best-effort when metadata persistence fails. */
async function removeStoredFile(root: string, storagePath: string): Promise<void> {
  const dest = resolveStoredFile(root, storagePath);
  const [a, b] = storagePath.split("/");
  try {
    if (!a || !b) return;
    await assertNoSymlinkAncestors(root, [a, b]);
    const info = await lstat(dest);
    if (info.isSymbolicLink() || !info.isFile()) return;
    await unlink(dest);
  } catch {
    /* already absent or unsafe */
  }
}

/**
 * Whether a stored file can stand in for the upload (dedupe). Integrity is
 * verified read-only first so a read-only/read-locked valid blob is never
 * misclassified as missing and replaced. Its modification time is
 * then refreshed under O_RDWR so an orphan cannot be swept while its row saves.
 */
async function reuseStored(
  file: string,
  upload: Pick<ReceivedUpload, "size" | "sha256">,
): Promise<{ reusable: boolean; existedValid: boolean }> {
  let existedValid = false;
  let readOpened: { handle: FileHandle; size: number };
  try {
    readOpened = await openNoFollow(file, constants.O_RDONLY);
  } catch {
    return { reusable: false, existedValid: false };
  }
  try {
    if (readOpened.size !== upload.size) {
      return { reusable: false, existedValid: false };
    }
    const digest = await sha256OfHandle(readOpened.handle);
    if (digest !== upload.sha256) {
      return { reusable: false, existedValid: false };
    }
    existedValid = true;
  } catch {
    return { reusable: false, existedValid: false };
  } finally {
    await readOpened.handle.close().catch(() => undefined);
  }

  let writeOpened: { handle: FileHandle; size: number };
  try {
    writeOpened = await openNoFollow(file, constants.O_RDWR);
  } catch {
    return { reusable: false, existedValid };
  }
  const { handle } = writeOpened;
  try {
    const now = new Date();
    await handle.utimes(now, now);
    const after = await handle.stat();
    const reusable =
      after.isFile() && after.size === upload.size && after.mtimeMs >= now.getTime() - 2_000;
    return { reusable, existedValid };
  } catch {
    return { reusable: false, existedValid };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function sha256OfHandle(handle: FileHandle): Promise<string | null> {
  try {
    const hash = createHash("sha256");
    const buf = Buffer.allocUnsafe(65_536);
    let offset = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, offset);
      if (bytesRead === 0) break;
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
      offset += bytesRead;
    }
    return hash.digest("hex");
  } catch {
    return null;
  }
}

export async function discardUpload(upload: Pick<ReceivedUpload, "tempPath">): Promise<void> {
  await unlink(upload.tempPath).catch(() => undefined);
}

/** A stored file's bytes no longer hash to the name they were stored under. */
export class StoredFileChangedError extends Error {
  constructor() {
    super("The stored bytes do not match their SHA-256");
    this.name = "StoredFileChangedError";
  }
}

/**
 * A pass-through for a download that hashes what it streams and fails at the
 * end when the bytes are not `sha256`: changed or damaged on disk (a desktop
 * user can write the Uploads folder; a disk or a scanner can damage a file).
 * The last chunk is held back until the hash is known, so a client never gets
 * a complete copy of wrong bytes: the response ends short of its
 * Content-Length and the browser marks the download failed.
 */
export function verifySha256(sha256: string): Transform {
  const hash = createHash("sha256");
  let held: Buffer | null = null;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      const previous = held;
      held = chunk;
      done(null, previous);
    },
    flush(done) {
      if (hash.digest("hex") !== sha256) {
        done(new StoredFileChangedError());
        return;
      }
      if (held) this.push(held);
      done();
    },
  });
}
