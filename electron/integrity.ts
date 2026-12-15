import crypto from "crypto";
import fs from "fs";
import path from "path";

export const INTEGRITY_MANIFEST_PATH = path.join(__dirname, "integrity-manifest.json");

export interface BakedUpdateConfig {
  disabled: boolean;
  feed: Record<string, unknown> | null;
  publisherNames: string[];
  /**
   * The build shipped without a signature on purpose: there is no subject to verify against,
   * so each downloaded installer is checked against the SHA-512 the release publishes instead
   * (electron/update-verify.ts). Never true alongside a publisher subject.
   */
  unverified: boolean;
}

export interface IntegrityManifest {
  version: 1;
  mode: "staged" | "packaged";
  files: Record<string, string>;
  update?: BakedUpdateConfig;
}

export class IntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntegrityError";
  }
}

export interface IntegrityCheckOptions {
  isPackaged?: boolean;
  resourcesPath?: string;
  manifestPath?: string;
}

export interface IntegrityCheckResult {
  ok: true;
  skipped: boolean;
  checkedFiles: number;
}

const SHA256_RE = /^[0-9a-f]{64}$/;
const APP_UPDATE_YML = "app-update.yml";

function detectPackaged(explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require("electron") as { app?: { isPackaged?: boolean } };
    return Boolean(electron?.app?.isPackaged);
  } catch {
    return false;
  }
}

function readManifest(manifestPath: string): IntegrityManifest {
  let raw: string;
  try {
    raw = fs.readFileSync(manifestPath, "utf8");
  } catch (err) {
    throw new IntegrityError(
      `Integrity manifest is missing or unreadable (${err instanceof Error ? err.message : String(err)}).`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new IntegrityError("Integrity manifest is corrupt JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new IntegrityError("Integrity manifest has invalid structure.");
  }
  const m = parsed as Partial<IntegrityManifest>;
  if (m.version !== 1 || (m.mode !== "staged" && m.mode !== "packaged")) {
    throw new IntegrityError("Integrity manifest has unsupported version or mode.");
  }
  if (!m.files || typeof m.files !== "object" || Array.isArray(m.files)) {
    throw new IntegrityError("Integrity manifest file map is missing.");
  }
  return m as IntegrityManifest;
}

async function sha256File(filePath: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  const file = await fs.promises.open(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(65536);
    for (;;) {
      const { bytesRead } = await file.read(buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    await file.close();
  }
  return hash.digest("hex");
}

/**
 * Files hashed at once. On a fresh install the antivirus scans each file the first time it is
 * opened, so overlapping a few reads is far quicker than one after another.
 */
const HASH_CONCURRENCY = 8;

/** Each file's SHA-256, in the order given, reading at most HASH_CONCURRENCY at a time. */
async function sha256Files(files: string[]): Promise<string[]> {
  const out = new Array<string>(files.length);
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next++;
      out[i] = await sha256File(files[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(HASH_CONCURRENCY, files.length) }, worker));
  return out;
}

async function collectActualTree(
  resourcesPath: string,
  rootSubdir: "db" | "standalone",
  out: Map<string, string>,
): Promise<void> {
  const rootDir = path.join(resourcesPath, rootSubdir);
  let rootStat: fs.Stats;
  try {
    rootStat = await fs.promises.lstat(rootDir);
  } catch {
    throw new IntegrityError(`Required resource folder is missing: ${rootSubdir}`);
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new IntegrityError(`Resource folder is invalid or a symlink: ${rootSubdir}`);
  }

  const walk = async (dir: string, relPrefix: string): Promise<void> => {
    const entries = (await fs.promises.readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const st = await fs.promises.lstat(full);
      if (st.isSymbolicLink()) {
        throw new IntegrityError(
          `Unexpected symlink in packaged resources: ${relPrefix}/${entry.name}`,
        );
      }
      const rel = `${relPrefix}/${entry.name}`;
      if (st.isDirectory()) {
        await walk(full, rel);
      } else if (st.isFile()) {
        out.set(rel, full);
      } else {
        throw new IntegrityError(`Unexpected special file in packaged resources: ${rel}`);
      }
    }
  };
  await walk(rootDir, rootSubdir);
}

/**
 * Manifest keys are "/"-joined relative paths produced by collectActualTree. A key can only
 * escape the resources directory through a whole path segment, so each segment is checked on
 * its own: a substring test for ".." also rejects legitimate directory names, and Next.js
 * names every catch-all route folder that way ("[...nextauth]").
 */
function isSafeRelativeKey(rel: string): boolean {
  if (rel.includes("\\") || rel.startsWith("/") || /^[a-zA-Z]:/.test(rel)) return false;
  return rel.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/**
 * Verifies resources/db/**, resources/standalone/**, and resources/app-update.yml
 * against the SHA-256 manifest sealed inside app.asar. Fails closed in packaged
 * builds on any missing, modified, symlinked, or unexpected extra file. All file reads are
 * asynchronous, so the app's windows keep responding while thousands of files are hashed.
 */
export async function verifyResourceIntegrity(
  opts: IntegrityCheckOptions = {},
): Promise<IntegrityCheckResult> {
  const packaged = detectPackaged(opts.isPackaged);
  if (!packaged) return { ok: true, skipped: true, checkedFiles: 0 };

  const resourcesPath = opts.resourcesPath ?? process.resourcesPath;
  if (!resourcesPath) {
    throw new IntegrityError("Packaged resourcesPath is not available.");
  }
  const manifestPath = opts.manifestPath ?? INTEGRITY_MANIFEST_PATH;
  const manifest = readManifest(manifestPath);
  if (manifest.mode !== "packaged") {
    throw new IntegrityError("Integrity manifest was not sealed for a packaged build.");
  }

  const expected = new Map<string, string>();
  let dbCount = 0;
  let standaloneCount = 0;
  for (const [rel, hex] of Object.entries(manifest.files)) {
    if (typeof hex !== "string" || !SHA256_RE.test(hex)) {
      throw new IntegrityError(`Invalid manifest digest for ${rel}.`);
    }
    const isAllowed =
      rel.startsWith("db/") || rel.startsWith("standalone/") || rel === APP_UPDATE_YML;
    if (!isAllowed || !isSafeRelativeKey(rel)) {
      throw new IntegrityError(`Unexpected manifest key: ${rel}.`);
    }
    if (rel.startsWith("db/")) dbCount += 1;
    if (rel.startsWith("standalone/")) standaloneCount += 1;
    expected.set(rel, hex.toLowerCase());
  }
  if (dbCount === 0 || standaloneCount === 0) {
    throw new IntegrityError("Integrity manifest does not cover required db and standalone files.");
  }

  const actual = new Map<string, string>();
  await collectActualTree(resourcesPath, "db", actual);
  await collectActualTree(resourcesPath, "standalone", actual);

  const appUpdatePath = path.join(resourcesPath, APP_UPDATE_YML);
  const st = await fs.promises.lstat(appUpdatePath).catch(() => null);
  if (st) {
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new IntegrityError(`${APP_UPDATE_YML} is not a regular file.`);
    }
    actual.set(APP_UPDATE_YML, appUpdatePath);
  }

  for (const rel of actual.keys()) {
    if (!expected.has(rel)) {
      throw new IntegrityError(`Unexpected extra file in packaged resources: ${rel}.`);
    }
  }
  const files: string[] = [];
  for (const rel of expected.keys()) {
    const full = actual.get(rel);
    if (!full) {
      throw new IntegrityError(`Missing packaged resource file: ${rel}.`);
    }
    files.push(full);
  }
  const hashes = await sha256Files(files);
  let i = 0;
  for (const [rel, expectedHex] of expected) {
    if (hashes[i++].toLowerCase() !== expectedHex) {
      throw new IntegrityError(`Tampered packaged resource file detected: ${rel}.`);
    }
  }

  return { ok: true, skipped: false, checkedFiles: expected.size };
}

/**
 * The whole rule about what an enabled configuration may look like, in one place, at the only
 * point the sealed configuration is read. An older manifest has no `unverified` key; absent
 * means false, so such a build keeps demanding a signature rather than silently dropping to
 * the weaker check.
 */
function isValidBakedUpdate(value: unknown): value is BakedUpdateConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const cfg = value as Partial<BakedUpdateConfig>;
  if (typeof cfg.disabled !== "boolean") return false;
  if (cfg.unverified !== undefined && typeof cfg.unverified !== "boolean") return false;
  if (
    !Array.isArray(cfg.publisherNames) ||
    !cfg.publisherNames.every((p) => typeof p === "string")
  ) {
    return false;
  }
  if (cfg.disabled) return cfg.feed === null && cfg.unverified !== true;
  if (!cfg.feed || typeof cfg.feed !== "object" || Array.isArray(cfg.feed)) return false;
  // Exactly one of the two checks is in force: a subject to verify against, or the digest.
  return cfg.unverified === true ? cfg.publisherNames.length === 0 : cfg.publisherNames.length > 0;
}

/**
 * Reads the build-sealed auto-update configuration from app.asar so runtime code
 * never trusts mutable resources/app-update.yml for feed URL or publisher subjects.
 */
export function readBakedUpdateConfig(
  opts: Pick<IntegrityCheckOptions, "isPackaged" | "manifestPath"> = {},
): BakedUpdateConfig | null {
  if (!detectPackaged(opts.isPackaged)) return null;
  const manifest = readManifest(opts.manifestPath ?? INTEGRITY_MANIFEST_PATH);
  if (manifest.mode !== "packaged" || !isValidBakedUpdate(manifest.update)) {
    throw new IntegrityError("Baked update configuration inside app.asar is missing or invalid.");
  }
  return { ...manifest.update, unverified: manifest.update.unverified === true };
}
