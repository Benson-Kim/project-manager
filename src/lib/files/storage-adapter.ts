import { constants } from "node:fs";
import { pipeline, Readable } from "node:stream";
import {
  assertNoSymlinkAncestors,
  commitUploadTracked,
  openNoFollow,
  removeStoredFile,
  resolveStoredFile,
  storagePathOf,
  StoredFileChangedError,
  storedFilesRoot,
  uploadsRoot,
  verifySha256,
  type ReceivedUpload,
  type TrackedCommit,
} from "./store";

export interface StoredReadStream {
  size: number;
  stream: ReadableStream<Uint8Array>;
}

/**
 * Backend-agnostic attachment byte store (ADR-0026 / ADR-0032).
 * Desktop and single-host Docker default to `PosixStorageAdapter`; multi-node
 * cloud deployments select `S3StorageAdapter` (`STORAGE_BACKEND=s3`).
 */
export interface StorageAdapter {
  readonly kind: "local" | "s3";
  commitFromTemp(upload: ReceivedUpload, contentType?: string): Promise<TrackedCommit>;
  headStored(
    storagePath: string,
    expectedSha256: string,
    expectedSize: number | null,
  ): Promise<{ size: number }>;
  openRead(
    storagePath: string,
    expectedSha256: string,
    expectedSize: number | null,
    onHashMismatch?: (err: unknown) => void,
  ): Promise<StoredReadStream>;
  remove(storagePath: string): Promise<void>;
}

function assertCanonicalStoragePath(storagePath: string, expectedSha256: string): void {
  if (storagePath !== storagePathOf(expectedSha256)) {
    throw new StoredFileChangedError();
  }
}

export class PosixStorageAdapter implements StorageAdapter {
  readonly kind = "local" as const;

  constructor(
    private readonly getWriteRoot: () => Promise<string> = uploadsRoot,
    private readonly getReadRoot: () => string = storedFilesRoot,
  ) {}

  async commitFromTemp(upload: ReceivedUpload): Promise<TrackedCommit> {
    return commitUploadTracked(await this.getWriteRoot(), upload);
  }

  async headStored(
    storagePath: string,
    expectedSha256: string,
    expectedSize: number | null,
  ): Promise<{ size: number }> {
    assertCanonicalStoragePath(storagePath, expectedSha256);
    const root = this.getReadRoot();
    const [a, b] = storagePath.split("/");
    await assertNoSymlinkAncestors(root, [a!, b!]);
    const absolute = resolveStoredFile(root, storagePath);
    const { handle, size } = await openNoFollow(absolute, constants.O_RDONLY);
    await handle.close().catch(() => undefined);
    if (expectedSize !== null && size !== expectedSize) {
      throw new StoredFileChangedError();
    }
    return { size };
  }

  async openRead(
    storagePath: string,
    expectedSha256: string,
    expectedSize: number | null,
    onHashMismatch?: (err: unknown) => void,
  ): Promise<StoredReadStream> {
    assertCanonicalStoragePath(storagePath, expectedSha256);
    const root = this.getReadRoot();
    const [a, b] = storagePath.split("/");
    await assertNoSymlinkAncestors(root, [a!, b!]);
    const absolute = resolveStoredFile(root, storagePath);
    const { handle, size } = await openNoFollow(absolute, constants.O_RDONLY);
    if (expectedSize !== null && size !== expectedSize) {
      await handle.close().catch(() => undefined);
      throw new StoredFileChangedError();
    }
    const rawStream = handle.createReadStream();
    const verified = pipeline(rawStream, verifySha256(expectedSha256), (err) => {
      if (err) onHashMismatch?.(err);
    });
    return {
      size,
      stream: Readable.toWeb(verified) as ReadableStream<Uint8Array>,
    };
  }

  async remove(storagePath: string): Promise<void> {
    await removeStoredFile(await this.getWriteRoot(), storagePath);
  }
}
