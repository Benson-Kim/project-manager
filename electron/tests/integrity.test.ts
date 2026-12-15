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
  const files: Record<string, string> = {
    "db/migrations/001_init.sql": sha256(sqlContent),
    "standalone/server.js": sha256(serverContent),
    "app-update.yml": sha256(updateYml),
  };
  const writeManifest = (override: Record<string, unknown> = {}) => {
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        version: 1,
        mode: "packaged",
        files,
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
  return { root, resDir, manifestPath, writeManifest, files };
}

describe("verifyResourceIntegrity & readBakedUpdateConfig", () => {
  it("skips cleanly in unpackaged dev mode", async () => {
    expect(await verifyResourceIntegrity({ isPackaged: false })).toEqual({
      ok: true,
      skipped: true,
      checkedFiles: 0,
    });
    expect(readBakedUpdateConfig({ isPackaged: false })).toBeNull();
  });

  it("passes when packaged resources and manifest match 1:1", async () => {
    const { resDir, manifestPath } = makePackagedFixture();
    expect(
      await verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).toEqual({ ok: true, skipped: false, checkedFiles: 3 });

    expect(readBakedUpdateConfig({ isPackaged: true, manifestPath })).toEqual({
      disabled: false,
      feed: { provider: "github", owner: "org", repo: "app" },
      publisherNames: ["CN=Example Ltd, O=Example Ltd, C=GB"],
      unverified: false,
    });
  });

  it("reads an unsigned build's configuration, which carries no subject", () => {
    const { manifestPath, writeManifest } = makePackagedFixture();
    writeManifest({
      update: {
        disabled: false,
        feed: { provider: "github", owner: "org", repo: "app" },
        publisherNames: [],
        unverified: true,
      },
    });
    expect(readBakedUpdateConfig({ isPackaged: true, manifestPath })).toEqual({
      disabled: false,
      feed: { provider: "github", owner: "org", repo: "app" },
      publisherNames: [],
      unverified: true,
    });
  });

  // An older manifest predates the mark. Absent means false, so such a build keeps asking for
  // a signature instead of quietly dropping to the weaker check.
  it("treats a missing unverified mark as false, so an old manifest cannot weaken the check", () => {
    const { manifestPath, writeManifest } = makePackagedFixture();
    writeManifest({
      update: {
        disabled: false,
        feed: { provider: "github", owner: "org", repo: "app" },
        publisherNames: [],
      },
    });
    expect(() => readBakedUpdateConfig({ isPackaged: true, manifestPath })).toThrow(IntegrityError);
  });

  it("refuses a configuration that claims both a subject and no signature check", () => {
    const { manifestPath, writeManifest } = makePackagedFixture();
    writeManifest({
      update: {
        disabled: false,
        feed: { provider: "github", owner: "org", repo: "app" },
        publisherNames: ["CN=Example Ltd, O=Example Ltd, C=GB"],
        unverified: true,
      },
    });
    expect(() => readBakedUpdateConfig({ isPackaged: true, manifestPath })).toThrow(IntegrityError);
  });

  it("fails closed when a packaged file is modified", async () => {
    const { resDir, manifestPath } = makePackagedFixture();
    fs.writeFileSync(path.join(resDir, "standalone", "server.js"), "console.log('pwn');\n");
    await expect(
      verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).rejects.toThrow(IntegrityError);
  });

  it("fails closed when an expected file is deleted", async () => {
    const { resDir, manifestPath } = makePackagedFixture();
    fs.rmSync(path.join(resDir, "db", "migrations", "001_init.sql"));
    await expect(
      verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).rejects.toThrow(/Missing packaged resource file/);
  });

  it("fails closed when an unexpected extra file is dropped in standalone or db", async () => {
    const { resDir, manifestPath } = makePackagedFixture();
    fs.writeFileSync(path.join(resDir, "standalone", "evil.js"), "evil();\n");
    await expect(
      verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).rejects.toThrow(/Unexpected extra file/);
  });

  it("hashes many files and still names the one that was changed", async () => {
    const { resDir, manifestPath, writeManifest, files } = makePackagedFixture();
    const extra: Record<string, string> = {};
    for (let i = 0; i < 40; i++) {
      const rel = `standalone/chunks/c${String(i).padStart(2, "0")}.js`;
      const content = `chunk ${i}\n`;
      const full = path.join(resDir, ...rel.split("/"));
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
      extra[rel] = sha256(content);
    }
    writeManifest({ files: { ...files, ...extra } });
    expect(
      await verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).toEqual({ ok: true, skipped: false, checkedFiles: 43 });

    fs.writeFileSync(path.join(resDir, "standalone", "chunks", "c23.js"), "changed\n");
    await expect(
      verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).rejects.toThrow("Tampered packaged resource file detected: standalone/chunks/c23.js.");
  });

  it("accepts a catch-all route folder, whose name contains two dots", async () => {
    const { resDir, manifestPath, writeManifest, files } = makePackagedFixture();
    const rel = "standalone/.next/server/app/api/auth/[...nextauth]/route.js";
    const content = "export const GET = () => {};\n";
    const full = path.join(resDir, ...rel.split("/"));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
    writeManifest({ files: { ...files, [rel]: sha256(content) } });

    expect(
      await verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).toEqual({ ok: true, skipped: false, checkedFiles: 4 });
  });

  it.each([
    "standalone/../../evil.js",
    "db/migrations/../../../evil.sql",
    "standalone/./server.js",
    "standalone/..\\..\\evil.js",
    "standalone//server.js",
    "/etc/passwd",
    "C:/Windows/System32/evil.dll",
    "evil.js",
  ])("fails closed on manifest key %s", async (rel) => {
    const { resDir, manifestPath, writeManifest, files } = makePackagedFixture();
    writeManifest({ files: { ...files, [rel]: sha256("evil") } });
    await expect(
      verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).rejects.toThrow(/Unexpected manifest key/);
  });

  it("fails closed when manifest is still in staged mode or missing update config", async () => {
    const { resDir, manifestPath, writeManifest } = makePackagedFixture();
    writeManifest({ mode: "staged" });
    await expect(
      verifyResourceIntegrity({ isPackaged: true, resourcesPath: resDir, manifestPath }),
    ).rejects.toThrow(IntegrityError);
    expect(() => readBakedUpdateConfig({ isPackaged: true, manifestPath })).toThrow(IntegrityError);
  });
});
