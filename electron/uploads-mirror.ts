import { createHash, randomBytes } from "crypto";
import { constants as fsConstants } from "fs";
import fs from "fs/promises";
import path from "path";

/**
 * Attachment backups for the desktop edition (ADR-0026 §9). Stored files are
 * named by their SHA-256 and never change, so mirroring = copying the ones the
 * copy folder lacks, or holds damaged; nothing is ever deleted there (a restore
 * may still need bytes the app has since swept). A backup takes a copy of the
 * wrong size as damaged (a truncated or half-synced file); hashing every copy on
 * each daily run would read, and on OneDrive download, the whole folder again.
 * A restore hashes them. Only the hash shards are copied:
 * <src>/<h0h1>/<h2h3>/<hash>; temp files of running uploads are not.
 * Each file lands under a temporary name first and is kept only when its bytes
 * hash to its name, so neither an interrupted copy nor a damaged source leaves
 * a file that a later run would take as good. A folder that cannot be read
 * fails the run: an empty listing would pass for "nothing new to copy".
 */
const SHARD = /^[0-9a-f]{2}$/;
const HASH = /^[0-9a-f]{64}$/;

export interface MirrorOptions {
  /**
   * Hash the target's existing files too, and replace those whose bytes changed (restore).
   * Without it, only a target file whose size differs from the source is replaced (backup).
   */
  replaceDamaged?: boolean;
}

export interface MirrorResult {
  /** Files copied: missing from the target, or replacing a damaged copy there. */
  copied: number;
  /** Source files whose bytes do not hash to their name ("ab/cd/abcd..."), not copied. */
  damaged: string[];
}

export async function mirrorUploads(
  sourceDir: string,
  targetDir: string,
  { replaceDamaged = false }: MirrorOptions = {},
): Promise<MirrorResult> {
  await assertNotSymlink(sourceDir);
  await assertNotSymlink(targetDir);
  const result: MirrorResult = { copied: 0, damaged: [] };
  for (const a of await subdirs(sourceDir)) {
    for (const b of await subdirs(path.join(sourceDir, a))) {
      const shard = path.join(sourceDir, a, b);
      for (const name of await files(shard)) {
        if (!HASH.test(name) || !name.startsWith(a + b)) continue;
        const source = path.join(shard, name);
        const srcStat = await lstatOrNull(source);
        if (!srcStat || srcStat.isSymbolicLink() || !srcStat.isFile()) continue;
        const dest = path.join(targetDir, a, b, name);
        const destStat = await lstatOrNull(dest);
        if (destStat) {
          if (destStat.isSymbolicLink() || !destStat.isFile()) {
            throw new Error(`Refusing symbolic link or non-file at ${dest}`);
          }
          const intact = replaceDamaged
            ? (await sha256Of(dest)) === name
            : destStat.size === srcStat.size;
          if (intact) continue;
        }
        await assertNotSymlink(path.join(targetDir, a));
        await assertNotSymlink(path.join(targetDir, a, b));
        await fs.mkdir(path.dirname(dest), { recursive: true });
        const partial = `${dest}.${randomBytes(8).toString("hex")}.partial`;
        await copyFileExclusive(source, partial);
        try {
          if ((await sha256Of(partial)) !== name) {
            await fs.unlink(partial).catch(() => undefined);
            result.damaged.push(`${a}/${b}/${name}`);
            continue;
          }
          await fs.rename(partial, dest);
          result.copied++;
        } catch (err) {
          await fs.unlink(partial).catch(() => undefined);
          throw err;
        }
      }
    }
  }
  return result;
}

/**
 * Where a restore finds attachment files: next to the chosen .bak (a backup
 * copy folder keeps them in <folder>\Uploads), then in this user's copy
 * folder. Each folder once, in that order.
 */
export function restoreSources(bakFile: string, copyDir: string): string[] {
  const candidates = [path.join(path.dirname(bakFile), "Uploads"), path.join(copyDir, "Uploads")];
  const key = (dir: string) => path.resolve(dir).toLowerCase();
  return candidates.filter((dir, i) => candidates.findIndex((d) => key(d) === key(dir)) === i);
}

/**
 * After a database restore: copy back every attachment file the uploads
 * folder lacks or holds damaged (the .bak holds only the rows). A source
 * folder that is not there is skipped; one that cannot be read fails.
 * `damaged` lists the files no source had intact.
 */
export async function restoreUploads(sources: string[], uploadsDir: string): Promise<MirrorResult> {
  let copied = 0;
  const damaged = new Set<string>();
  for (const dir of sources) {
    if (!(await exists(dir))) continue;
    const result = await mirrorUploads(dir, uploadsDir, { replaceDamaged: true });
    copied += result.copied;
    for (const file of result.damaged) damaged.add(file);
  }
  const unrestored: string[] = [];
  for (const file of damaged) {
    // A later source may have had it intact.
    const restored = path.join(uploadsDir, ...file.split("/"));
    if (!(await exists(restored)) || (await sha256Of(restored)) !== path.basename(file)) {
      unrestored.push(file);
    }
  }
  return { copied, damaged: unrestored };
}

/**
 * Whether an attachment's file is in the uploads folder, as the app would open it: a regular
 * file in its own shard folders, no link anywhere on the way. Its bytes are not read.
 */
export async function isStored(uploadsDir: string, hash: string): Promise<boolean> {
  if (!HASH.test(hash)) return false;
  let current = uploadsDir;
  for (const part of [hash.slice(0, 2), hash.slice(2, 4)]) {
    current = path.join(current, part);
    if (!(await lstatOrNull(current))?.isDirectory()) return false;
  }
  return (await lstatOrNull(path.join(current, hash)))?.isFile() ?? false;
}

async function subdirs(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => !e.isSymbolicLink() && e.isDirectory() && SHARD.test(e.name))
    .map((e) => e.name);
}

async function files(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries.filter((e) => !e.isSymbolicLink() && e.isFile()).map((e) => e.name);
}

async function lstatOrNull(file: string) {
  try {
    return await fs.lstat(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

async function assertNotSymlink(target: string): Promise<void> {
  const stat = await lstatOrNull(target);
  if (stat?.isSymbolicLink()) {
    throw new Error(`Refusing symbolic link at ${target}`);
  }
}

const OPEN_RDONLY_NOFOLLOW = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);

async function copyFileExclusive(source: string, tempPath: string): Promise<void> {
  const st = await fs.lstat(source);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Refusing non-regular source at ${source}`);
  }
  const srcHandle = await fs.open(source, OPEN_RDONLY_NOFOLLOW);
  let dstHandle: fs.FileHandle | null = null;
  try {
    const openedStat = await srcHandle.stat();
    if (!openedStat.isFile() || openedStat.dev !== st.dev || openedStat.ino !== st.ino) {
      throw new Error(`Refusing swapped or non-regular source at ${source}`);
    }
    dstHandle = await fs.open(tempPath, "wx");
    const buffer = Buffer.allocUnsafe(65536);
    let offset = 0;
    while (true) {
      const { bytesRead } = await srcHandle.read(buffer, 0, buffer.length, offset);
      if (bytesRead === 0) break;
      let written = 0;
      while (written < bytesRead) {
        const { bytesWritten } = await dstHandle.write(buffer, written, bytesRead - written);
        if (bytesWritten === 0) throw new Error(`Could not finish copying ${source}`);
        written += bytesWritten;
      }
      offset += bytesRead;
    }
  } catch (err) {
    await dstHandle?.close().catch(() => undefined);
    dstHandle = null;
    await fs.unlink(tempPath).catch(() => undefined);
    throw err;
  } finally {
    await dstHandle?.close().catch(() => undefined);
    await srcHandle.close().catch(() => undefined);
  }
}

/** False only when it is not there; any other error (access, I/O) is thrown. */
async function exists(file: string): Promise<boolean> {
  return (await lstatOrNull(file)) !== null;
}

async function sha256Of(file: string): Promise<string> {
  const st = await fs.lstat(file);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(`Refusing symbolic link or non-regular file at ${file}`);
  }
  const handle = await fs.open(file, OPEN_RDONLY_NOFOLLOW);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== st.dev || opened.ino !== st.ino) {
      throw new Error(`Refusing swapped or non-regular file at ${file}`);
    }
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(65536);
    let offset = 0;
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      offset += bytesRead;
    }
    return hash.digest("hex");
  } finally {
    await handle.close();
  }
}
