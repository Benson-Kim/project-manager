import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  normalizePeVersion,
  parseDistinguishedName,
  publisherSubjectMatches,
  verifyInstallerIntegrity,
} from "../update-verify";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createFakeInstaller(content = "MZ-fake-installer"): { filePath: string; sha512: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modulus-upd-verify-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "Modulus-Setup-1.0.2.exe");
  fs.writeFileSync(filePath, content);
  const sha512 = crypto.createHash("sha512").update(content).digest("base64");
  return { filePath, sha512 };
}

const PUBLISHER = "CN=Elian Digital Solutions Ltd, O=Elian Digital Solutions Ltd, C=GB";

describe("DN parsing and PE version helpers", () => {
  it("parses quoted and escaped Distinguished Names", () => {
    const dn = parseDistinguishedName('CN="Acme, Inc.", O=Acme\\, Corp, C=GB');
    expect(dn.get("CN")).toBe("Acme, Inc.");
    expect(dn.get("O")).toBe("Acme, Corp");
    expect(dn.get("C")).toBe("GB");
  });

  it("matches all components of a full DN and rejects partial mismatch", () => {
    expect(publisherSubjectMatches(PUBLISHER, [PUBLISHER])).toBe(true);
    expect(
      publisherSubjectMatches("CN=Elian Digital Solutions Ltd, O=Other, C=GB", [PUBLISHER]),
    ).toBe(false);
    expect(publisherSubjectMatches(PUBLISHER, [])).toBe(false);
  });

  it("normalizes 4-part PE versions ending in .0 to 3-part semver", () => {
    expect(normalizePeVersion("1.2.3.0")).toBe("1.2.3");
    expect(normalizePeVersion("1.2.3.4")).toBe("1.2.3.4");
    expect(normalizePeVersion("v2.0.1")).toBe("2.0.1");
    expect(normalizePeVersion("bad")).toBeNull();
  });
});

describe("verifyInstallerIntegrity (fail-closed Authenticode & anti-downgrade)", () => {
  it("accepts a validly signed installer with matching publisher, SHA-512, and newer PE version", async () => {
    const { filePath, sha512 } = createFakeInstaller();
    const res = await verifyInstallerIntegrity({
      filePath,
      expectedVersion: "1.0.2",
      currentVersion: "1.0.1",
      publisherNames: [PUBLISHER],
      expectedSha512: sha512,
      runProbe: async () => ({
        Path: filePath,
        Status: "Valid",
        Subject: PUBLISHER,
        ProductVersion: "1.0.2.0",
        FileVersion: "1.0.2.0",
      }),
    });
    expect(res).toBeNull();
  });

  it("fails closed when baked publisherNames is empty", async () => {
    const { filePath } = createFakeInstaller();
    const res = await verifyInstallerIntegrity({
      filePath,
      expectedVersion: "1.0.2",
      currentVersion: "1.0.1",
      publisherNames: [],
      runProbe: async () => ({
        Path: filePath,
        Status: "Valid",
        Subject: PUBLISHER,
        ProductVersion: "1.0.2",
      }),
    });
    expect(res).toMatch(/no baked publisher/i);
  });

  it("refuses Authenticode status other than Valid", async () => {
    const { filePath } = createFakeInstaller();
    for (const status of ["NotSigned", "HashMismatch", "UnknownError", null]) {
      const res = await verifyInstallerIntegrity({
        filePath,
        expectedVersion: "1.0.2",
        currentVersion: "1.0.1",
        publisherNames: [PUBLISHER],
        runProbe: async () => ({
          Path: filePath,
          Status: status,
          Subject: PUBLISHER,
          ProductVersion: "1.0.2",
        }),
      });
      expect(res).toMatch(/status/i);
    }
  });

  it("fails closed if the Authenticode probe command errors", async () => {
    const { filePath } = createFakeInstaller();
    const res = await verifyInstallerIntegrity({
      filePath,
      expectedVersion: "1.0.2",
      currentVersion: "1.0.1",
      publisherNames: [PUBLISHER],
      runProbe: async () => {
        throw new Error("Authenticode probe failed: PowerShell missing");
      },
    });
    expect(res).toMatch(/probe failed/i);
  });

  it("blocks validly signed downgrade attacks and PE version mismatches", async () => {
    const { filePath } = createFakeInstaller();
    // Valid signature from real publisher, but binary PE version is an older release (downgrade)
    const downgrade = await verifyInstallerIntegrity({
      filePath,
      expectedVersion: "1.0.2",
      currentVersion: "1.0.1",
      publisherNames: [PUBLISHER],
      runProbe: async () => ({
        Path: filePath,
        Status: "Valid",
        Subject: PUBLISHER,
        ProductVersion: "1.0.0.0",
      }),
    });
    expect(downgrade).toMatch(/does not match metadata version/i);

    const sameVersion = await verifyInstallerIntegrity({
      filePath,
      expectedVersion: "1.0.1",
      currentVersion: "1.0.1",
      publisherNames: [PUBLISHER],
      runProbe: async () => ({
        Path: filePath,
        Status: "Valid",
        Subject: PUBLISHER,
        ProductVersion: "1.0.1.0",
      }),
    });
    expect(sameVersion).toMatch(/refusing update version/i);
  });

  it("refuses SHA-512 mismatch before executing the installer", async () => {
    const { filePath } = createFakeInstaller("real-bytes");
    const wrongSha = crypto.createHash("sha512").update("tampered-bytes").digest("base64");
    const res = await verifyInstallerIntegrity({
      filePath,
      expectedVersion: "1.0.2",
      currentVersion: "1.0.1",
      publisherNames: [PUBLISHER],
      expectedSha512: wrongSha,
      runProbe: async () => ({
        Path: filePath,
        Status: "Valid",
        Subject: PUBLISHER,
        ProductVersion: "1.0.2.0",
      }),
    });
    expect(res).toMatch(/sha-512/i);
  });
});

describe("verifyInstallerIntegrity on a build that ships unsigned on purpose", () => {
  const probeMustNotRun = async (): Promise<never> => {
    throw new Error("the Authenticode probe ran on an unsigned build");
  };

  it("accepts an unsigned installer whose digest matches the one in the release", async () => {
    const { filePath, sha512 } = createFakeInstaller();
    const res = await verifyInstallerIntegrity({
      filePath,
      expectedVersion: "1.0.2",
      currentVersion: "1.0.1",
      publisherNames: [],
      expectedSha512: sha512,
      allowUnsigned: true,
      runProbe: probeMustNotRun,
    });
    expect(res).toBeNull();
  });

  it("still refuses a file whose bytes are not the ones the release published", async () => {
    const { filePath } = createFakeInstaller();
    const other = crypto.createHash("sha512").update("something-else").digest("base64");
    const res = await verifyInstallerIntegrity({
      filePath,
      expectedVersion: "1.0.2",
      currentVersion: "1.0.1",
      publisherNames: [],
      expectedSha512: other,
      allowUnsigned: true,
      runProbe: probeMustNotRun,
    });
    expect(res).toMatch(/sha-512/i);
  });

  // Without a signature the digest is the only check left, so a release that publishes none
  // leaves nothing to check and the installer is refused rather than run on trust.
  it("refuses when the release publishes no digest", async () => {
    const { filePath } = createFakeInstaller();
    const res = await verifyInstallerIntegrity({
      filePath,
      expectedVersion: "1.0.2",
      currentVersion: "1.0.1",
      publisherNames: [],
      allowUnsigned: true,
      runProbe: probeMustNotRun,
    });
    expect(res).toMatch(/digest/i);
  });

  it("refuses a configuration that names a subject and skips the signature check at once", async () => {
    const { filePath, sha512 } = createFakeInstaller();
    const res = await verifyInstallerIntegrity({
      filePath,
      expectedVersion: "1.0.2",
      currentVersion: "1.0.1",
      publisherNames: [PUBLISHER],
      expectedSha512: sha512,
      allowUnsigned: true,
      runProbe: probeMustNotRun,
    });
    expect(res).toMatch(/both/i);
  });

  it("still blocks a downgrade, digest or no digest", async () => {
    const { filePath, sha512 } = createFakeInstaller();
    const res = await verifyInstallerIntegrity({
      filePath,
      expectedVersion: "1.0.0",
      currentVersion: "1.0.1",
      publisherNames: [],
      expectedSha512: sha512,
      allowUnsigned: true,
      runProbe: probeMustNotRun,
    });
    expect(res).toMatch(/refusing update version/i);
  });
});
