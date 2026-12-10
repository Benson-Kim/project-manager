import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, readdir, rename, rmdir, unlink } from "node:fs/promises";
import path from "node:path";
import { assertNoSymlinkAncestors, openNoFollow, TEMP_DIR } from "./store";

/**
 * The orphan sweep (ADR-0026 §5). Removing an attachment only soft-deletes its
 * row, and identical bytes are shared, so stored files are deleted here, later:
 * a file goes when no row in `retained` (live, or deleted within the grace
 * period — usp_FileAttachment_ListRetained) uses its hash AND it is older than
 * the grace period (an upload may have been stored a moment before its row).
 * Temp files from aborted uploads older than a day go too.
 *
 * It deletes only regular files whose names are exactly hashes inside the
 * <h0h1>/<h2h3> shards (or anything in .tmp), never a folder, and it never
 * follows links. Server only.
 */

export const SWEEP_GRACE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const SHARD = /^[0-9a-f]{2}$/;
const HASH = /^[0-9a-f]{64}$/;
const ASIDE = /^([0-9a-f]{64})\.[0-9a-f-]{36}\.sweep$/;

export interface SweepResult {
  /** Stored files deleted. */
  deleted: number;
  /** Stored files kept (in use, or too recent to judge). */
  kept: number;
  /** Abandoned temp files deleted. */
  tempDeleted: number;
}

export async function sweepOrphanFiles(
  root: string,
  retained: ReadonlySet<string>,
  { graceDays = SWEEP_GRACE_DAYS, now = new Date() }: { graceDays?: number; now?: Date } = {},
): Promise<SweepResult> {
  const cutoff = now.getTime() - graceDays * DAY_MS;
  const result: SweepResult = { deleted: 0, kept: 0, tempDeleted: 0 };

  try {
    await assertNoSymlinkAncestors(root);
  } catch {
    return result;
  }

  for (const a of await dirNames(root)) {
    if (!SHARD.test(a)) continue;
    const levelA = path.join(root, a);
    try {
      await assertNoSymlinkAncestors(root, [a]);
    } catch {
      continue;
    }

    for (const b of await dirNames(levelA)) {
      if (!SHARD.test(b)) continue;
      const shard = path.join(levelA, b);
      try {
        await assertNoSymlinkAncestors(root, [a, b]);
      } catch {
        continue;
      }

      for (const name of await fileNames(shard)) {
        const aside = ASIDE.exec(name);
        if (aside) {
          // Left by a sweep that stopped half-way: never overwrite a newer valid copy.
          await restoreAside(path.join(shard, name), path.join(shard, aside[1]!), aside[1]!);
          continue;
        }
        if (!HASH.test(name) || !name.startsWith(a + b)) continue;
        const file = path.join(shard, name);
        if (retained.has(name) || (await modifiedAt(file)) > cutoff) {
          result.kept++;
        } else if (await removeIfStillOld(file, cutoff)) {
          result.deleted++;
        }
      }
      await rmdir(shard).catch(() => undefined);
    }
    await rmdir(levelA).catch(() => undefined);
  }

  const temp = path.join(/* turbopackIgnore: true */ root, TEMP_DIR);
  try {
    await assertNoSymlinkAncestors(root, [TEMP_DIR]);
    for (const name of await fileNames(temp)) {
      const file = path.join(temp, name);
      if ((await modifiedAt(file)) < now.getTime() - DAY_MS && (await remove(file))) {
        result.tempDeleted++;
      }
    }
  } catch {
    /* .tmp absent or unsafe */
  }

  return result;
}

async function dirNames(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() && !e.isSymbolicLink()).map((e) => e.name);
  } catch {
    return [];
  }
}

async function fileNames(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isFile() && !e.isSymbolicLink()).map((e) => e.name);
  } catch {
    return [];
  }
}

/** Modification time in ms; +Infinity when unreadable or symlink, so the file is kept. */
async function modifiedAt(file: string): Promise<number> {
  try {
    const stat = await lstat(file);
    return !stat.isSymbolicLink() && stat.isFile() ? stat.mtimeMs : Number.POSITIVE_INFINITY;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/** Deletes a stored file judged old, unless an upload reused it meanwhile. */
async function removeIfStillOld(file: string, cutoff: number): Promise<boolean> {
  const aside = `${file}.${randomUUID()}.sweep`;
  try {
    const stat = await lstat(file);
    if (stat.isSymbolicLink() || !stat.isFile()) return false;
    await rename(file, aside);
  } catch {
    return false;
  }
  if ((await modifiedAt(aside)) > cutoff) {
    const hash = path.basename(file);
    await restoreAside(aside, file, hash);
    return false;
  }
  return remove(aside);
}

async function sha256Valid(file: string, expectedHash: string): Promise<boolean> {
  try {
    const { handle } = await openNoFollow(file, constants.O_RDONLY);
    try {
      const hash = createHash("sha256");
      const buf = Buffer.allocUnsafe(65_536);
      for (;;) {
        const { bytesRead } = await handle.read(buf, 0, buf.length, null);
        if (bytesRead === 0) break;
        hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
      }
      return hash.digest("hex") === expectedHash;
    } finally {
      await handle.close().catch(() => undefined);
    }
  } catch {
    return false;
  }
}

/**
 * Put a renamed-aside file back ONLY if it is intact and no valid live copy already sits at `file`
 * (using atomic hard-link + unlink so a concurrent upload landing at `file` is never overwritten).
 */
async function restoreAside(aside: string, file: string, expectedHash: string): Promise<void> {
  if (!(await sha256Valid(aside, expectedHash))) {
    await remove(aside);
    return;
  }
  const existing = await lstat(file).catch(() => null);
  if (existing) {
    if (
      existing.isFile() &&
      !existing.isSymbolicLink() &&
      (await sha256Valid(file, expectedHash))
    ) {
      await remove(aside);
      return;
    }
    if (existing.isSymbolicLink() || !existing.isFile()) {
      return;
    }
  }
  try {
    await link(aside, file);
    await remove(aside);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      // Another upload landed a fresh copy at `file` concurrently: keep the fresh copy.
      await remove(aside);
      return;
    }
    // Fallback for filesystems without hard links (e.g. FAT/exFAT): only rename when still absent.
    if (!(await lstat(file).catch(() => null))) {
      try {
        await rename(aside, file);
      } catch {
        if ((await modifiedAt(file)) !== Number.POSITIVE_INFINITY) await remove(aside);
      }
    }
  }
}

async function remove(file: string): Promise<boolean> {
  try {
    const info = await lstat(file);
    if (info.isSymbolicLink() || !info.isFile()) return false;
    await unlink(file);
    return true;
  } catch {
    return false;
  }
}
