import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  hasAnySymlinkAncestorFs,
  hasRemoteReparseTargetFs,
  isUncLinkTarget,
  lstatKindFs,
} from "../local-path-win";

describe("isUncLinkTarget", () => {
  it("flags UNC and kernel NT UNC link targets", () => {
    expect(isUncLinkTarget("\\\\fileserver\\share")).toBe(true);
    expect(isUncLinkTarget("\\\\?\\UNC\\fileserver\\share")).toBe(true);
    expect(isUncLinkTarget("\\??\\UNC\\fileserver\\share")).toBe(true);
    expect(isUncLinkTarget("D:\\Projects\\Modulus")).toBe(false);
    expect(isUncLinkTarget("\\\\?\\D:\\Projects")).toBe(false);
  });
});

describe("lstatKindFs and hasRemoteReparseTargetFs", () => {
  it("distinguishes regular files and directories without following symlinks", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modulus-lstat-"));
    try {
      const file = path.join(dir, "plan.pdf");
      fs.writeFileSync(file, "pdf");
      expect(lstatKindFs(dir)).toBe("folder");
      expect(lstatKindFs(file)).toBe("file");
      expect(lstatKindFs(path.join(dir, "missing"))).toBeNull();
      expect(await hasRemoteReparseTargetFs(file, async () => false)).toBe(false);
      expect(await hasRemoteReparseTargetFs(file, async () => true)).toBe(true);
      expect(hasAnySymlinkAncestorFs(file)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
