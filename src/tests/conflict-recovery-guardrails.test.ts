import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "tests" ? [] : walk(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const files = walk(join(ROOT, "src")).map((file) => ({
  path: relative(ROOT, file).split("\\").join("/"),
  text: readFileSync(file, "utf8"),
}));

describe("a refused save never ends in a bare reload", () => {
  it("reloads the page only from the conflict dialog's own Discard and reload", () => {
    const reloading = files
      .filter(({ text }) => /location\.reload\(/.test(text))
      .map(({ path }) => path);
    expect(reloading).toEqual(["src/components/ui/conflict-dialog.tsx"]);
  });

  it("gives every recovery button the record's way out", () => {
    const missing = files
      .filter(({ text }) => text.includes("<ConflictRecoveryButton"))
      .filter(({ text }) => !/<ConflictRecoveryButton[^>]*recovery=\{/.test(text))
      .map(({ path }) => path);
    expect(missing).toEqual([]);
  });
});
