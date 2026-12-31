import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (...p) => fs.readFileSync(path.join(root, ...p), "utf8");

const build = read("scripts", "desktop", "build.mjs");
const elevated = read("electron", "elevated-setup.ts");
const hashesModule = read("electron", "setup-hashes.ts");
const builder = read("electron-builder.config.cjs");

const shippedName = (constant) => elevated.match(new RegExp(`${constant} = "([^"]+)"`))?.[1];

describe("the checksums the elevated setup checks against", () => {
  it("are fixed into the main bundle by the desktop build under the name the app reads", () => {
    const declared = hashesModule.match(/declare const (__\w+__)/)?.[1];
    expect(declared).toBe("__SETUP_HASHES__");
    expect(build).toMatch(
      /define:\s*\{[\s\S]*?__SETUP_HASHES__:\s*JSON\.stringify\(await setupHashes\(\)\)/,
    );
  });

  it("cover every file the elevated step stages, hashed from the file the installer ships", () => {
    const body = build.match(/async function setupHashes\(\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    for (const constant of [
      "PROVISION_FILE",
      "REMOVE_ALL_USERS_FILE",
      "STAGE_RESTORE_FILE",
      "PUBLISHER_FILE",
      "SQL_MEDIA_FILE",
    ]) {
      const name = shippedName(constant);
      expect(name, constant).toBeTruthy();
      expect(body).toContain(`"${name}"`);
    }
    expect(body).toContain('"electron", "setup", "provision.ps1"');
    expect(body).toContain('"electron", "setup", "remove-all-users-install.ps1"');
    expect(body).toContain('"electron", "setup", "stage-restore.ps1"');
    expect(body).toContain('"build-resources", "publisher.cer"');
    expect(body).toContain("sql-express.pin.json");
    expect(builder).toMatch(
      /from: r\("electron", "setup"\),\s*to: "setup",\s*filter: \["provision\.ps1", "remove-all-users-install\.ps1", "stage-restore\.ps1"\]/,
    );
    expect(builder).toContain('PUBLISHER_CER, to: "setup/publisher.cer"');
  });

  it("hashes SQL Server media unconditionally (slim installers still need it for Repair) and gates publisher.cer on shipCertificate", () => {
    const body = build.match(/async function setupHashes\(\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(body).not.toMatch(/if \(full\)/);
    expect(body).toContain("SQLEXPR_x64_ENU.exe");
    expect(body).toMatch(/signingConfig\(process\.env,\s*existsSync\(certificate\)\)\.shipCertificate/);
  });

  it("writes NSIS setup hashes under build/ (never inside appDir) and checks elevate.exe is absent", () => {
    expect(build).toContain('join(root, "build", "nsis-setup-hashes.nsh")');
    expect(build).not.toContain('join(appDir, "nsis-setup-hashes.nsh")');
    expect(build).toContain('join(unpacked, "elevate.exe")');
  });
});
