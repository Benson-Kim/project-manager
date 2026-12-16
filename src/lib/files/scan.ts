import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, open } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { getAvEnv, type AvEnv } from "@/lib/env";

/**
 * Anti-virus hook (STANDARDS §4, ADR-0026 §4). Every upload passes through
 * here after its type is accepted and before it is stored.
 *
 * Modes (`AV_MODE`):
 *  - `clamd`: streams bytes over TCP using ClamAV `zINSTREAM\0` (Docker/Linux/server)
 *  - `defender`: invokes Microsoft Defender `MpCmdRun.exe -Scan -ScanType 3` (Windows Desktop)
 *  - `disabled`: allowed in non-production or when `AV_ALLOW_UNSCANNED=true`; fails closed in prod
 *
 * `AV_ALLOW_UNSCANNED=true` also keeps a file whose scan could not run. A file
 * found to hold malware is refused whatever the setting.
 *
 * Server only.
 */
export type ScanResult =
  { clean: true; unscanned?: true } | { clean: false; reason: string; unavailable?: boolean };

export interface ScanDeps {
  env?: Partial<AvEnv>;
  nodeEnv?: string;
  connect?: (port: number, host: string) => net.Socket;
  execDefender?: (
    exePath: string,
    args: readonly string[],
    timeoutMs: number,
  ) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
}

const DEFAULT_DEFENDER_PATH = path.win32.join(
  process.env.ProgramFiles || "C:\\Program Files",
  "Windows Defender",
  "MpCmdRun.exe",
);

/**
 * MpCmdRun answers 2 for malware and also when it could not scan: on a PC protected by another
 * antivirus, or when Defender itself cannot start. Only a failure prints one of these lines, whose
 * wording depends on the Defender version. A scan that finished is never read as a failure, as
 * the names inside a scanned archive are printed too.
 */
const DEFENDER_SCAN_ERROR =
  /^(?:CmdTool: Failed with hr = |[\w.:]+ failed with )(0x[0-9a-f]{8})\b/im;
const DEFENDER_SCAN_RESULT = /^Scan finished|\bthreats?\b/im;

function defenderScanError(output: string): string | undefined {
  return DEFENDER_SCAN_RESULT.test(output) ? undefined : DEFENDER_SCAN_ERROR.exec(output)?.[1];
}

/**
 * Defender cannot start without SystemDrive, which the desktop app's short list of passed-on
 * variables leaves out.
 */
export function defenderProcessEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const given = (name: string) =>
    Object.entries(base).find(([key, value]) => key.toUpperCase() === name && value)?.[1];
  if (given("SYSTEMDRIVE")) return base;
  const windows = given("SYSTEMROOT") ?? given("WINDIR") ?? "C:\\Windows";
  return { ...base, SystemDrive: path.win32.parse(windows).root.replace(/\\$/, "") || "C:" };
}

const CHUNK_SIZE = 64 * 1024;

function defaultExecDefender(
  exePath: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      exePath,
      [...args],
      {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 64 * 1024,
        env: defenderProcessEnv(),
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ exitCode: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
          return;
        }
        const code = (err as NodeJS.ErrnoException & { code?: number | string }).code;
        resolve({
          exitCode: typeof code === "number" ? code : -1,
          stdout: String(stdout ?? ""),
          stderr: String(stderr ?? err.message),
        });
      },
    );
  });
}

async function assertNoSymlinkDir(dir: string): Promise<void> {
  const parsed = path.parse(path.resolve(dir));
  const rel = path.relative(parsed.root, path.resolve(dir));
  const parts = rel ? rel.split(path.sep).filter(Boolean) : [];
  let cursor = parsed.root;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    try {
      const st = await lstat(cursor);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new Error("Quarantine ancestor is not a real directory");
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      throw err;
    }
  }
}

async function openRegularNoFollow(filePath: string) {
  const linkStat = await lstat(filePath);
  if (linkStat.isSymbolicLink() || !linkStat.isFile()) {
    throw new Error("Refusing non-regular file");
  }
  const oNoFollow = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;
  const handle = await open(filePath, constants.O_RDONLY | oNoFollow);
  try {
    const fdStat = await handle.stat();
    if (!fdStat.isFile() || fdStat.dev !== linkStat.dev || fdStat.ino !== linkStat.ino) {
      throw new Error("File changed or linked during open");
    }
    return handle;
  } catch (err) {
    await handle.close().catch(() => undefined);
    throw err;
  }
}

async function quarantineFile(filePath: string, quarantineDir: string): Promise<void> {
  await assertNoSymlinkDir(quarantineDir);
  await mkdir(quarantineDir, { recursive: true });
  await assertNoSymlinkDir(quarantineDir);

  const hash = createHash("sha256");
  const handle = await openRegularNoFollow(filePath);
  try {
    const buf = Buffer.allocUnsafe(CHUNK_SIZE);
    for (;;) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    await handle.close();
  }
  const dest = path.join(quarantineDir, `${hash.digest("hex")}.${randomUUID()}.quarantine`);
  await copyFile(filePath, dest, constants.COPYFILE_EXCL).catch(() => undefined);
}

async function scanWithClamd(
  filePath: string,
  env: AvEnv,
  connectFn: (port: number, host: string) => net.Socket,
): Promise<ScanResult> {
  let handle: Awaited<ReturnType<typeof openRegularNoFollow>>;
  try {
    handle = await openRegularNoFollow(filePath);
  } catch {
    return { clean: false, reason: "scan-unavailable", unavailable: true };
  }

  return new Promise<ScanResult>((resolve) => {
    const socket = connectFn(env.CLAMD_PORT, env.CLAMD_HOST);
    let settled = false;
    let reply = "";
    let resolveDrain: (() => void) | null = null;
    const finish = (res: ScanResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveDrain?.();
      resolveDrain = null;
      socket.destroy();
      void handle.close().catch(() => undefined);
      resolve(res);
    };

    const waitForDrain = () =>
      new Promise<void>((r) => {
        if (settled) {
          r();
          return;
        }
        const done = () => {
          socket.off("drain", done);
          if (resolveDrain === done) resolveDrain = null;
          r();
        };
        resolveDrain = done;
        socket.once("drain", done);
      });

    const timer = setTimeout(() => {
      finish({ clean: false, reason: "scan-timeout", unavailable: true });
    }, env.AV_TIMEOUT_MS);

    socket.on("error", () =>
      finish({ clean: false, reason: "scan-unavailable", unavailable: true }),
    );
    socket.on("close", () =>
      finish({ clean: false, reason: "scan-unavailable", unavailable: true }),
    );
    socket.on("data", (chunk: Buffer) => {
      reply += chunk.toString("utf8");
      if (reply.length > 4096) {
        finish({ clean: false, reason: "scan-unavailable", unavailable: true });
      }
    });
    socket.on("end", () => {
      const normalized = reply.replace(/\0+$/, "").trim();
      if (/^stream:\s*OK$/i.test(normalized)) {
        finish({ clean: true });
      } else if (/FOUND$/i.test(normalized)) {
        finish({ clean: false, reason: "malware-detected" });
      } else {
        finish({ clean: false, reason: "scan-unavailable", unavailable: true });
      }
    });

    socket.once("connect", async () => {
      try {
        socket.write("zINSTREAM\0");
        const header = Buffer.allocUnsafe(4);
        const buf = Buffer.allocUnsafe(CHUNK_SIZE);
        for (;;) {
          if (settled) return;
          const { bytesRead } = await handle.read(buf, 0, buf.length, null);
          if (bytesRead === 0) break;
          const chunk = bytesRead === buf.length ? buf : buf.subarray(0, bytesRead);
          header.writeUInt32BE(bytesRead, 0);
          if (!socket.write(header)) {
            await waitForDrain();
          }
          if (!socket.write(chunk)) {
            await waitForDrain();
          }
        }
        socket.end(Buffer.alloc(4));
      } catch {
        finish({ clean: false, reason: "scan-unavailable", unavailable: true });
      }
    });
  });
}

async function isRegularFile(filePath: string): Promise<boolean> {
  const st = await lstat(filePath).catch(() => null);
  return st !== null && st.isFile() && !st.isSymbolicLink();
}

async function scanWithDefender(
  filePath: string,
  env: AvEnv,
  execFn: NonNullable<ScanDeps["execDefender"]>,
): Promise<ScanResult> {
  if (!(await isRegularFile(filePath))) {
    return { clean: false, reason: "scan-unavailable", unavailable: true };
  }
  const exePath = env.DEFENDER_MPCMDRUN_PATH ?? DEFAULT_DEFENDER_PATH;
  if (!path.win32.isAbsolute(exePath) && !path.isAbsolute(exePath)) {
    return { clean: false, reason: "scan-unavailable", unavailable: true };
  }
  const args = ["-Scan", "-ScanType", "3", "-File", filePath, "-DisableRemediation"];
  const outcome = await execFn(exePath, args, env.AV_TIMEOUT_MS);
  if (outcome.exitCode === 0) return { clean: true };
  const error = defenderScanError(`${outcome.stdout}\n${outcome.stderr}`);
  if (outcome.exitCode === 2 && !error) return { clean: false, reason: "malware-detected" };
  return {
    clean: false,
    reason: error ? `scan-unavailable (${error})` : "scan-unavailable",
    unavailable: true,
  };
}

export async function scanFile(filePath: string, deps: ScanDeps = {}): Promise<ScanResult> {
  const env: AvEnv = deps.env
    ? {
        AV_MODE: "disabled",
        AV_ALLOW_UNSCANNED: false,
        CLAMD_HOST: "127.0.0.1",
        CLAMD_PORT: 3310,
        DEFENDER_MPCMDRUN_PATH: undefined,
        AV_TIMEOUT_MS: 30_000,
        AV_QUARANTINE_DIR: undefined,
        ...deps.env,
      }
    : getAvEnv();
  const nodeEnv = deps.nodeEnv ?? process.env.NODE_ENV;
  const mode = env.AV_MODE ?? "disabled";

  if (mode === "disabled") {
    if (nodeEnv === "production" && !env.AV_ALLOW_UNSCANNED) {
      return { clean: false, reason: "antivirus-unavailable", unavailable: true };
    }
    return { clean: true };
  }

  const result =
    mode === "clamd"
      ? await scanWithClamd(
          filePath,
          env,
          deps.connect ?? ((port, host) => net.createConnection(port, host)),
        )
      : await scanWithDefender(filePath, env, deps.execDefender ?? defaultExecDefender);

  if (result.clean) return result;
  if (result.unavailable) {
    if (!env.AV_ALLOW_UNSCANNED || !(await isRegularFile(filePath))) return result;
    console.warn(`[files.scan] kept a file without a virus check: ${result.reason}`);
    return { clean: true, unscanned: true };
  }
  if (env.AV_QUARANTINE_DIR) {
    await quarantineFile(filePath, env.AV_QUARANTINE_DIR).catch(() => undefined);
  }
  return result;
}
