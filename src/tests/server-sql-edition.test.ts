import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * The server edition runs at clients. SQL Server Developer is licensed for development and
 * testing only, and the edition clients get instead (Express) cannot compress a backup, so the
 * default edition and the backup script have to agree.
 */
const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const hasTools =
  spawnSync("sh", ["-c", "command -v xxd && command -v gzip && command -v tar"]).status === 0;

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** Runs scripts/backup.sh against a stand-in sqlcmd that reports `edition`. */
function backup(edition: string) {
  const dir = mkdtempSync(join(tmpdir(), "pm-backup-")).replaceAll("\\", "/");
  folders.push(dir);
  mkdirSync(`${dir}/bin`);
  const sqlcmd = `${dir}/bin/sqlcmd`;
  writeFileSync(
    sqlcmd,
    [
      "#!/bin/sh",
      'for last; do :; done; q="$last"',
      'printf "%s\\n" "$q" >> "$FAKE_LOG"',
      'case "$q" in',
      '  *SERVERPROPERTY*) echo "$FAKE_EDITION" ;;',
      "  *COMPRESSION*)",
      '    case "$FAKE_EDITION" in Express*) echo "Msg 1844: not supported on Express" >&2; exit 1 ;; esac ;;',
      "  *OPENROWSET*) echo 0x6261636b7570 ;;",
      "esac",
    ].join("\n"),
  );
  chmodSync(sqlcmd, 0o755);
  const result = spawnSync(
    "sh",
    ["-c", 'PATH="$(cd "$0/bin" && pwd):$PATH" exec sh scripts/backup.sh', dir],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: {
        ...process.env,
        DB_ADMIN_PASSWORD: "unused",
        BACKUP_DIR: "/server/backup",
        BACKUP_OUT_DIR: `${dir}/out`,
        BACKUP_UPLOAD_CMD: "",
        UPLOADS_DIR: "",
        FAKE_EDITION: edition,
        FAKE_LOG: `${dir}/queries.log`,
      },
    },
  );
  const statements = readFileSync(`${dir}/queries.log`, "utf8")
    .split("\n")
    .filter((line) => line.startsWith("BACKUP "));
  return { status: result.status, stderr: result.stderr, statements, dir };
}

describe("the server edition's SQL Server edition", () => {
  it("defaults to Express and never to Developer", () => {
    expect(read("docker-compose.yml")).toMatch(/^\s*MSSQL_PID: "\$\{MSSQL_PID:-Express\}"$/m);
    expect(read(".env.example")).not.toMatch(/^MSSQL_PID=/m);
  });

  it.runIf(hasTools)("backs up on Express, which refuses compression", () => {
    const run = backup("Express Edition (64-bit)");
    expect(run.stderr).not.toContain("1844");
    expect(run.status).toBe(0);
    expect(run.statements).toHaveLength(3);
    for (const statement of run.statements) {
      expect(statement).not.toContain("COMPRESSION");
      expect(statement).toContain("CHECKSUM");
    }
    expect(readdirSync(`${run.dir}/out`).filter((name) => name.endsWith(".gz"))).toHaveLength(3);
  });

  it.runIf(hasTools)("compresses where the edition can, and not on one it does not know", () => {
    for (const edition of ["Developer Edition (64-bit)", "Standard Edition (64-bit)"]) {
      const run = backup(edition);
      expect(run.status).toBe(0);
      expect(run.statements).toHaveLength(3);
      for (const statement of run.statements) expect(statement).toContain("COMPRESSION");
    }
    const unknown = backup("Web Edition (64-bit)");
    expect(unknown.status).toBe(0);
    for (const statement of unknown.statements) expect(statement).not.toContain("COMPRESSION");
  });
});
