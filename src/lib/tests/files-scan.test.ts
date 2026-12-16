import { EventEmitter } from "node:events";
import { mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import type net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defenderProcessEnv, scanFile } from "../files/scan";

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "pm-scan-"));
  file = path.join(dir, "sample.pdf");
  await writeFile(file, "%PDF-1.7\ntest\n%%EOF\n");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function fakeSocket(response: string, failEvent?: "error" | "hang") {
  return () => {
    const sock = new EventEmitter() as EventEmitter & {
      write: (d: unknown) => boolean;
      end: (d?: unknown) => void;
      destroy: () => void;
    };
    const chunks: Buffer[] = [];
    sock.write = (d: unknown) => {
      chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(String(d)));
      return true;
    };
    sock.end = (d?: unknown) => {
      if (d) chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(String(d)));
      if (failEvent === "hang") return;
      queueMicrotask(() => {
        sock.emit("data", Buffer.from(response));
        sock.emit("end");
      });
    };
    sock.destroy = vi.fn();
    queueMicrotask(() => {
      if (failEvent === "error") sock.emit("error", new Error("ECONNREFUSED"));
      else sock.emit("connect");
    });
    return sock as unknown as net.Socket;
  };
}

describe("scanFile (AV modes, fail-closed prod, clamd & Defender)", () => {
  it("fails closed in production when AV_MODE is disabled without AV_ALLOW_UNSCANNED", async () => {
    const res = await scanFile(file, {
      nodeEnv: "production",
      env: {
        AV_MODE: "disabled",
        AV_ALLOW_UNSCANNED: false,
        CLAMD_HOST: "127.0.0.1",
        CLAMD_PORT: 3310,
        AV_TIMEOUT_MS: 5000,
      },
    });
    expect(res).toEqual({ clean: false, reason: "antivirus-unavailable", unavailable: true });
  });

  it("allows disabled mode in dev or when AV_ALLOW_UNSCANNED is explicitly true", async () => {
    expect(
      await scanFile(file, {
        nodeEnv: "production",
        env: {
          AV_MODE: "disabled",
          AV_ALLOW_UNSCANNED: true,
          CLAMD_HOST: "127.0.0.1",
          CLAMD_PORT: 3310,
          AV_TIMEOUT_MS: 5000,
        },
      }),
    ).toEqual({ clean: true });
  });

  it("scans cleanly via clamd INSTREAM and quarantines malware detections", async () => {
    const qDir = path.join(dir, "quarantine");
    const ok = await scanFile(file, {
      env: {
        AV_MODE: "clamd",
        AV_ALLOW_UNSCANNED: false,
        CLAMD_HOST: "127.0.0.1",
        CLAMD_PORT: 3310,
        AV_TIMEOUT_MS: 5000,
        AV_QUARANTINE_DIR: qDir,
      },
      connect: fakeSocket("stream: OK\0"),
    });
    expect(ok).toEqual({ clean: true });

    const infected = await scanFile(file, {
      env: {
        AV_MODE: "clamd",
        AV_ALLOW_UNSCANNED: false,
        CLAMD_HOST: "127.0.0.1",
        CLAMD_PORT: 3310,
        AV_TIMEOUT_MS: 5000,
        AV_QUARANTINE_DIR: qDir,
      },
      connect: fakeSocket("stream: Eicar-Signature FOUND\0"),
    });
    expect(infected).toEqual({ clean: false, reason: "malware-detected" });
    expect((await readdir(qDir)).length).toBe(1);

    const unavailable = await scanFile(file, {
      env: {
        AV_MODE: "clamd",
        AV_ALLOW_UNSCANNED: false,
        CLAMD_HOST: "127.0.0.1",
        CLAMD_PORT: 3310,
        AV_TIMEOUT_MS: 5000,
      },
      connect: fakeSocket("", "error"),
    });
    expect(unavailable).toEqual({ clean: false, reason: "scan-unavailable", unavailable: true });

    const abruptClose = await scanFile(file, {
      env: {
        AV_MODE: "clamd",
        AV_ALLOW_UNSCANNED: false,
        CLAMD_HOST: "127.0.0.1",
        CLAMD_PORT: 3310,
        AV_TIMEOUT_MS: 5000,
      },
      connect: () => {
        const sock = new EventEmitter() as EventEmitter & {
          write: () => boolean;
          end: () => void;
          destroy: () => void;
        };
        sock.write = () => false; // force backpressure drain wait
        sock.end = () => undefined;
        sock.destroy = vi.fn();
        queueMicrotask(() => {
          sock.emit("connect");
          queueMicrotask(() => sock.emit("close"));
        });
        return sock as unknown as net.Socket;
      },
    });
    expect(abruptClose).toEqual({ clean: false, reason: "scan-unavailable", unavailable: true });
  });

  it("refuses symlinks and handles Defender MpCmdRun clean/infected/unavailable results", async () => {
    const link = path.join(dir, "link.pdf");
    await symlink(file, link).catch(() => undefined);
    if (await readdir(dir).then((list) => list.includes("link.pdf"))) {
      const linkRes = await scanFile(link, {
        env: {
          AV_MODE: "defender",
          AV_ALLOW_UNSCANNED: false,
          CLAMD_HOST: "127.0.0.1",
          CLAMD_PORT: 3310,
          DEFENDER_MPCMDRUN_PATH: "C:\\Program Files\\Windows Defender\\MpCmdRun.exe",
          AV_TIMEOUT_MS: 5000,
        },
        execDefender: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
      });
      expect(linkRes.clean).toBe(false);
    }

    const baseEnv = {
      AV_MODE: "defender" as const,
      AV_ALLOW_UNSCANNED: false,
      CLAMD_HOST: "127.0.0.1",
      CLAMD_PORT: 3310,
      DEFENDER_MPCMDRUN_PATH: "C:\\Program Files\\Windows Defender\\MpCmdRun.exe",
      AV_TIMEOUT_MS: 5000,
    };
    expect(
      await scanFile(file, {
        env: baseEnv,
        execDefender: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
      }),
    ).toEqual({ clean: true });
    expect(
      await scanFile(file, {
        env: baseEnv,
        execDefender: async () => ({ exitCode: 2, stdout: "Threat detected", stderr: "" }),
      }),
    ).toEqual({ clean: false, reason: "malware-detected" });
    expect(
      await scanFile(file, {
        env: baseEnv,
        execDefender: async () => ({ exitCode: -1, stdout: "", stderr: "timeout" }),
      }),
    ).toEqual({ clean: false, reason: "scan-unavailable", unavailable: true });
  });
});

describe("a Defender scan that cannot run", () => {
  const COULD_NOT_RUN = {
    exitCode: 2,
    stdout: "CmdTool: Failed with hr = 0x800106BA. Check MpCmdRun.log for more information\r\n",
    stderr: "",
  };
  const THREAT = {
    exitCode: 2,
    stdout: "Scan starting...\r\nScan finished.\r\nScanning sample.pdf found 1 threats.\r\n",
    stderr: "",
  };
  const scan = (outcome: typeof THREAT, allowUnscanned: boolean, target = file) =>
    scanFile(target, {
      env: { AV_MODE: "defender", AV_ALLOW_UNSCANNED: allowUnscanned },
      nodeEnv: "production",
      execDefender: async () => outcome,
    });

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is not taken for malware, though Defender answers 2 for both", async () => {
    expect(await scan(COULD_NOT_RUN, false)).toEqual({
      clean: false,
      reason: "scan-unavailable (0x800106BA)",
      unavailable: true,
    });
    expect(await scan(THREAT, false)).toEqual({ clean: false, reason: "malware-detected" });
  });

  it("is told apart when Defender itself could not start, as newer versions say it", async () => {
    const couldNotStart = {
      exitCode: 2,
      stdout: "autoInitMpCmdRun.Initialize failed with 0x800700a1\r\n",
      stderr: "",
    };
    expect(await scan(couldNotStart, false)).toEqual({
      clean: false,
      reason: "scan-unavailable (0x800700a1)",
      unavailable: true,
    });
    expect(await scan(couldNotStart, true)).toEqual({ clean: true, unscanned: true });
  });

  it("never reads a finished scan as a failed one, whatever the flagged file is called", async () => {
    const named = "x failed with 0x80070002";
    for (const stdout of [
      `Scan starting...\r\nScan finished.\r\nScanning a.zip found 1 threats.\r\n${named}\r\n`,
      `LIST OF DETECTED THREATS\r\nfile : a.zip->\r\nx.y failed with 0x80070002\r\n`,
    ])
      expect(await scan({ exitCode: 2, stdout, stderr: "" }, true)).toEqual({
        clean: false,
        reason: "malware-detected",
      });
  });

  it("starts Defender with the system drive the desktop app leaves out", () => {
    expect(
      defenderProcessEnv({ SystemRoot: "D:\\Windows" } as unknown as NodeJS.ProcessEnv),
    ).toEqual({
      SystemRoot: "D:\\Windows",
      SystemDrive: "D:",
    });
    expect(defenderProcessEnv({} as NodeJS.ProcessEnv).SystemDrive).toBe("C:");
    const full = { SYSTEMDRIVE: "E:", SystemRoot: "D:\\Windows" } as unknown as NodeJS.ProcessEnv;
    expect(defenderProcessEnv(full)).toBe(full);
  });

  it("keeps the file where unscanned files are allowed, and says so in the log", async () => {
    expect(await scan(COULD_NOT_RUN, true)).toEqual({ clean: true, unscanned: true });
    expect(await scan({ exitCode: -1, stdout: "", stderr: "timeout" }, true)).toEqual({
      clean: true,
      unscanned: true,
    });
    expect(vi.mocked(console.warn).mock.calls.flat().join("\n")).toContain("0x800106BA");
  });

  it("still refuses malware, and a 2 it does not recognise, where unscanned files are allowed", async () => {
    expect(await scan(THREAT, true)).toEqual({ clean: false, reason: "malware-detected" });
    expect(await scan({ exitCode: 2, stdout: "", stderr: "" }, true)).toEqual({
      clean: false,
      reason: "malware-detected",
    });
  });

  it("still refuses what is not a regular file where unscanned files are allowed", async () => {
    expect((await scan({ exitCode: 0, stdout: "", stderr: "" }, true, dir)).clean).toBe(false);
    expect((await scan(COULD_NOT_RUN, true, path.join(dir, "missing"))).clean).toBe(false);
  });

  it("applies to a ClamAV server that does not answer too", async () => {
    const unreachable = (allowUnscanned: boolean) =>
      scanFile(file, {
        env: { AV_MODE: "clamd", AV_ALLOW_UNSCANNED: allowUnscanned },
        nodeEnv: "production",
        connect: fakeSocket("", "error"),
      });
    expect((await unreachable(false)).clean).toBe(false);
    expect(await unreachable(true)).toEqual({ clean: true, unscanned: true });
  });
});
