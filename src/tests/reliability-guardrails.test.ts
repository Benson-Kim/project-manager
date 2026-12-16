import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const stripSqlComments = (sql: string) =>
  sql
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, "");

function walkFiles(dir: string, ext: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walkFiles(full, ext, out);
    else if (name.endsWith(ext)) out.push(full);
  }
  return out;
}

describe("reliability static guardrails", () => {
  it("never uses bare ROLLBACK in stored procedures under db/procs/", () => {
    const procFiles = walkFiles("db/procs", ".sql");
    expect(procFiles.length).toBeGreaterThan(100);
    const offenders: string[] = [];
    for (const file of procFiles) {
      const cleaned = stripSqlComments(readFileSync(file, "utf8"));
      if (/\bROLLBACK\b/i.test(cleaned)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it("uses null-safe ISNULL(ProjectId, 0) comparisons in nullable-project update procs", () => {
    for (const file of [
      "db/procs/todo-item/usp_TodoItem_Update.sql",
      "db/procs/daily-activity/usp_DailyActivity_Update.sql",
      "db/procs/daily-activity/usp_DailyActivity_SetProject.sql",
    ]) {
      const cleaned = stripSqlComments(readFileSync(file, "utf8"));
      expect(cleaned, file).toMatch(
        /ISNULL\s*\(\s*[\w.@]+\s*,\s*0\s*\)\s*<>\s*ISNULL\s*\(\s*[\w.@]+\s*,\s*0\s*\)/i,
      );
    }
  });

  it("caps built daily-activity todo titles at 255 chars and defines idempotent reliability indexes and lease table", () => {
    const buildProc = stripSqlComments(
      readFileSync("db/procs/todo-item/usp_Todo_BuildFromDailyActivity.sql", "utf8"),
    );
    expect(buildProc).toMatch(/LEFT\s*\([\s\S]*?,\s*255\s*\)/i);
    expect(buildProc).toMatch(/WITH\s*\(\s*UPDLOCK\s*,\s*HOLDLOCK\s*\)/i);

    const migration = readFileSync("db/migrations/156_reliability_fixes.sql", "utf8");
    expect(migration).toContain("IX_BoardCard_KeyDeliverable");
    expect(migration).toContain("app.PushDispatchLease");
    expect(migration).toContain("IF NOT EXISTS");
    expect(migration).not.toMatch(/UPDATE|DELETE FROM/);
  });

  it("provides route-level and global Next.js error boundaries", () => {
    for (const file of [
      "src/app/global-error.tsx",
      "src/app/(app)/error.tsx",
      "src/app/(print)/error.tsx",
      "src/app/login/error.tsx",
    ]) {
      expect(existsSync(file), file).toBe(true);
    }
  });

  it("resets inFlight.current inside finally in shared drawing autosave hook and delegates from whiteboard/diagram", () => {
    const shared = readFileSync("src/components/shell/use-drawing-save.ts", "utf8");
    expect(shared).toMatch(/finally\s*\{[\s\S]*?inFlight\.current\s*=\s*false/);
    for (const file of [
      "src/modules/whiteboard/components/use-whiteboard-save.ts",
      "src/modules/bpmn/components/use-diagram-save.ts",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).toMatch(/return\s+useDrawingSave\s*\(/);
    }
  });

  it("normalizes promise chains in canvas and swim-lane hooks so rejections never poison queues", () => {
    for (const file of [
      "src/modules/requirements/components/canvas/use-swim-lanes.ts",
      "src/modules/requirements/components/canvas/use-canvas-link-styles.ts",
    ]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).toMatch(/\.catch\s*\(/);
    }
    const queueSrc = readFileSync("src/modules/requirements/canvas/save-queue.ts", "utf8");
    expect(queueSrc).toMatch(/\.then\s*\(\s*ignore\s*,\s*ignore\s*\)/);
    const nodesSrc = readFileSync(
      "src/modules/requirements/components/canvas/use-canvas-nodes.ts",
      "utf8",
    );
    expect(nodesSrc).toMatch(/try\s*\{[\s\S]*?await enqueue\([\s\S]*?\}\s*catch/);
  });

  it("never parses HTML date inputs as local midnight without Z in governance views", () => {
    const govFiles = walkFiles("src/modules/governance/components", ".tsx");
    for (const file of govFiles) {
      const src = readFileSync(file, "utf8");
      expect(src, file).not.toMatch(/T00:00:00[`'"]/);
    }
  });

  it("guards ALTER DATABASE SINGLE_USER / MULTI_USER with ONLINE checks in desktop and shell restore", () => {
    const desktopBackup = readFileSync("electron/backup.ts", "utf8");
    const shellRestore = readFileSync("scripts/restore.sh", "utf8");
    expect(desktopBackup).toContain("state_desc = N'ONLINE'");
    expect(shellRestore).toContain("state_desc = N'ONLINE'");
  });

  it("releases single-instance lock before relaunching in electron/main.ts", () => {
    const main = readFileSync("electron/main.ts", "utf8");
    const releaseIdx = main.indexOf("app.releaseSingleInstanceLock()");
    const relaunchIdx = main.indexOf("app.relaunch()");
    expect(releaseIdx).toBeGreaterThan(-1);
    expect(relaunchIdx).toBeGreaterThan(releaseIdx);
  });
});
