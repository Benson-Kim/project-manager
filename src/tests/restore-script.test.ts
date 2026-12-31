import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = process.cwd();
const VERSION = "20261231-010203";
const hasTools =
  spawnSync("sh", ["-c", "command -v mktemp && command -v gzip && command -v gunzip"]).status === 0;

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** Runs a restore script against a stand-in sqlcmd that records each call. */
function restore(
  opts: { parts?: string[]; markFails?: boolean; access?: string; script?: string } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "pm-restore-")).replaceAll("\\", "/");
  folders.push(dir);
  for (const sub of ["bin", "set", "server", "lone/scripts"])
    mkdirSync(`${dir}/${sub}`, { recursive: true });
  for (const part of opts.parts ?? ["full"]) {
    const ext = part === "log" ? "trn" : "bak";
    writeFileSync(`${dir}/set/ProjectManager-${part}-${VERSION}.${ext}.gz`, gzipSync("x"));
  }
  writeFileSync(
    `${dir}/bin/sqlcmd`,
    [
      "#!/bin/sh",
      'printf "%s\\n" "$*" >> "$FAKE_LOG"',
      'case "$*" in',
      '  *"SELECT user_access_desc"*) echo "$FAKE_ACCESS" ;;',
      '  *" -i "*) exit "$FAKE_MARK_STATUS" ;;',
      '  *"RESTORE DATABASE"*) exit "$FAKE_RESTORE_STATUS" ;;',
      "esac",
    ].join("\n"),
  );
  chmodSync(`${dir}/bin/sqlcmd`, 0o755);
  if (opts.script === "lone")
    copyFileSync(join(ROOT, "scripts/restore.sh"), `${dir}/lone/scripts/restore.sh`);
  const script = opts.script === "lone" ? `${dir}/lone/scripts/restore.sh` : "scripts/restore.sh";
  const result = spawnSync(
    "sh",
    ["-c", 'PATH="$(cd "$0/bin" && pwd):$PATH" exec sh "$1" "$2"', dir, script, VERSION],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: {
        ...process.env,
        DB_SERVER: "no-such-host.invalid",
        DB_ADMIN_PASSWORD: "unused",
        BACKUP_DIR: `${dir}/server`,
        BACKUP_SOURCE_DIR: `${dir}/set`,
        FAKE_LOG: `${dir}/log`,
        FAKE_ACCESS: opts.access ?? "MULTI_USER",
        FAKE_MARK_STATUS: opts.markFails ? "1" : "0",
        FAKE_RESTORE_STATUS: "0",
      },
    },
  );
  let calls: string[] = [];
  try {
    calls = readFileSync(`${dir}/log`, "utf8").trim().split("\n");
  } catch {
    /* sqlcmd was never called */
  }
  return { status: result.status, stderr: result.stderr, calls };
}

const at = (calls: string[], text: string) => calls.findIndex((call) => call.includes(text));

describe.skipIf(!hasTools)("scripts/restore.sh and the calendar links", () => {
  it("keeps the app out until the restored links are marked", () => {
    const { status, calls } = restore();
    expect(status).toBe(0);
    const restored = at(calls, "WITH RECOVERY, REPLACE, RESTRICTED_USER");
    const marked = at(calls, "mark-calendar-links.sql");
    const opened = at(calls, "SET MULTI_USER");
    expect(restored).toBeGreaterThan(-1);
    expect(at(calls, "SET RESTRICTED_USER")).toBeGreaterThan(restored);
    expect(marked).toBeGreaterThan(at(calls, "SET RESTRICTED_USER"));
    expect(opened).toBeGreaterThan(marked);
    expect(calls[marked]).toContain("-d ProjectManager");
  });

  it("restricts the last statement of a full, differential and log chain", () => {
    const { calls } = restore({ parts: ["full", "diff", "log"] });
    expect(at(calls, "RESTORE LOG [ProjectManager]")).toBeGreaterThan(-1);
    expect(calls[at(calls, "RESTORE LOG [ProjectManager]")]).toContain("RESTRICTED_USER");
  });

  it("leaves the database closed and says so when marking fails", () => {
    const { status, stderr, calls } = restore({ markFails: true });
    expect(status).not.toBe(0);
    expect(stderr).toContain("RESTRICTED_USER");
    expect(at(calls, "SET MULTI_USER")).toBe(-1);
  });

  it("stops before touching the database when the marking file is missing", () => {
    const { status, stderr, calls } = restore({ script: "lone" });
    expect(status).not.toBe(0);
    expect(stderr).toContain("mark-calendar-links.sql");
    expect(calls).toEqual([]);
  });
});
