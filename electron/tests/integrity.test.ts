import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { IntegrityError, readBakedUpdateConfig, verifyResourceIntegrity } from "../integrity";

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length > 0) {
    fs.rmSync(dirs.pop()!, { recursive: true, force: true });
  }
});

function sha256(content: string | Buffer): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function makePackagedFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "modulus-integrity-"));
  dirs.push(root);
  const resDir = path.join(root, "resources");
  fs.mkdirSync(path.join(resDir, "db", "migrations"), { recursive: true });
  fs.mkdirSync(path.join(resDir, "standalone"), { recursive: true });
  const sqlContent = "SELECT 1;\n";
  const serverContent = "console.log('hi');\n";
  const updateYml = "provider: github\n";
  fs.writeFileSync(path.join(resDir, "db", "migrations", "001_init.sql"), sqlContent);
  fs.writeFileSync(path.join(resDir, "standalone", "server.js"), serverContent);
  fs.writeFileSync(path.join(resDir, "app-update.yml"), updateYml);

  const manifestPath = path.join(root, "integrity-manifest.json");
  const writeManifest = (override: Record<string, unknown> = {}) => {
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        version: 1,
        mode: "packaged",
        files: {
          "db/migrations/001_init.sql": sha256(sqlContent),
          "standalone/server.js": sha256(serverContent),
          "app-update.yml": sha256(updateYml),
        },
        update: {
          disabled: false,
          feed: { provider: "github", owner: "org", repo: "app" },
          publisherNames: ["CN=Example Ltd, O=Example Ltd, C=GB"],
        },
        ...override,
      }),
    );
  };
  writeManifest();
  return { root, resDir, manifestPath, writeManifest };
}

describe("verifyResourceIntegrity & readBakedUpdateConfig", () => {
  it("skips cleanly in unpackaged dev mode", () => {
    expect(verifyResourceIntegrity({ isPackaged: false })).toEqual({
      ok: true,
      skipped: true,
      checkedFiles: 0,
    });
    expect(readBakedUpdateConfig({ isPackaged: false })).toBeNull();
  });

  it("passes when packaged resources and manifest match 1:1", () => {
    const { resDir, manifestPath } = makePackagedFixture();
    expect(
      verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).toEqual({ ok: true, skipped: false, checkedFiles: 3 });

    expect(readBakedUpdateConfig({ isPackaged: true, manifestPath })).toEqual({
      disabled: false,
      feed: { provider: "github", owner: "org", repo: "app" },
      publisherNames: ["CN=Example Ltd, O=Example Ltd, C=GB"],
    });
  });

  it("fails closed when a packaged file is modified", () => {
    const { resDir, manifestPath } = makePackagedFixture();
    fs.writeFileSync(path.join(resDir, "standalone", "server.js"), "console.log('pwn');\n");
    expect(() =>
      verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).toThrow(IntegrityError);
  });

  it("fails closed when an expected file is deleted", () => {
    const { resDir, manifestPath } = makePackagedFixture();
    fs.rmSync(path.join(resDir, "db", "migrations", "001_init.sql"));
    expect(() =>
      verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).toThrow(/Missing packaged resource file/);
  });

  it("fails closed when an unexpected extra file is dropped in standalone or db", () => {
    const { resDir, manifestPath } = makePackagedFixture();
    fs.writeFileSync(path.join(resDir, "standalone", "evil.js"), "evil();\n");
    expect(() =>
      verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).toThrow(/Unexpected extra file/);
  });

  it("fails closed when manifest is still in staged mode or missing update config", () => {
    const { resDir, manifestPath, writeManifest } = makePackagedFixture();
    writeManifest({ mode: "staged" });
    expect(() =>
      verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).toThrow(IntegrityError);
    expect(() => readBakedUpdateConfig({ isPackaged: true, manifestPath })).toThrow(IntegrityError);
  });
});
