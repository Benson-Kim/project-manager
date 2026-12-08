// Seals the SHA-256 manifest of packaged resources (db/**, standalone/**, app-update.yml)
// and the baked update configuration into resources/app.asar after code signing, then
// updates the Windows PE INTEGRITY/ELECTRONASAR resource in the main executable.

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const asar = require("@electron/asar");
const { readAsarHeader } = require("app-builder-lib/out/asar/asar");
const { NtExecutable, NtExecutableResource } = require("resedit");

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(65536);
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      hash.update(n === buf.length ? buf : buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

function walkTree(dir, prefix, out) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      walkTree(full, rel, out);
    } else if (entry.isFile()) {
      out[rel] = sha256File(full);
    }
  }
}

function collectResourceHashes(resourcesDir) {
  const files = {};
  walkTree(path.join(resourcesDir, "db"), "db", files);
  walkTree(path.join(resourcesDir, "standalone"), "standalone", files);
  const appUpdate = path.join(resourcesDir, "app-update.yml");
  if (fs.existsSync(appUpdate)) {
    files["app-update.yml"] = sha256File(appUpdate);
  }
  return files;
}

/**
 * The update configuration baked into app.asar and read at startup (electron/updater.ts).
 *
 * An enabled configuration must name at least one publisher subject. electron-updater
 * verifies every installer it downloads against them, so an app that has a feed but no
 * subject refuses its own updates: it starts, logs an error on each launch and never
 * moves off the version it was installed with. That build cannot be repaired from the
 * feed afterwards — each PC needs an installer run by hand — so refuse to produce it.
 *
 * allowUnverified is for a release meant to ship without signing. The feed is kept and the
 * configuration is marked unverified: the app still updates itself, and checks each installer
 * against the SHA-512 the release publishes in latest.yml rather than against a signature.
 * The two can never both apply — an unverified configuration carries no subject at all — so
 * the app cannot be talked into skipping a check a signed build would have made.
 */
function buildUpdateConfig(feed, publisherNames, { allowUnverified = false } = {}) {
  const off = { disabled: true, feed: null, publisherNames: [], unverified: false };
  if (!feed || !Array.isArray(feed) || feed.length === 0) return off;
  const publishers = (Array.isArray(publisherNames) ? publisherNames : [])
    .map((name) => (typeof name === "string" ? name.trim() : ""))
    .filter((name) => name !== "");
  if (publishers.length === 0) {
    if (!allowUnverified) {
      throw new Error(
        "This build has an update feed but no publisher subject, so every app installed " +
          "from it would refuse the update it downloads and stay on this version. " +
          "Configure signing (PM_PUBLISHER with a signing method, docs/RELEASE-CHECKLIST.md), " +
          "or build without a feed (PM_UPDATE_FEED=off), or set PM_ALLOW_UNSIGNED_RELEASE=true " +
          "to update without checking the installer's signature.",
      );
    }
    return { disabled: false, feed: { ...feed[0] }, publisherNames: [], unverified: true };
  }
  return {
    disabled: false,
    feed: { ...feed[0] },
    publisherNames: [...publishers],
    unverified: false,
  };
}

function replaceExeAsarIntegrity(executablePath, newAsarHeaderHash) {
  const buffer = fs.readFileSync(executablePath);
  const executable = NtExecutable.from(buffer);
  const resource = NtExecutableResource.from(executable);
  const entry = resource.entries.find(
    (e) => String(e.type) === "INTEGRITY" && String(e.id) === "ELECTRONASAR",
  );
  if (!entry || !entry.bin) {
    throw new Error(`ELECTRONASAR integrity resource missing in ${executablePath}`);
  }
  const list = JSON.parse(Buffer.from(entry.bin).toString("utf8"));
  const target = list.find(
    (item) => path.win32.normalize(item.file).toLowerCase() === "resources\\app.asar",
  );
  if (!target) {
    throw new Error(`resources\\app.asar entry missing in ELECTRONASAR for ${executablePath}`);
  }
  target.alg = "SHA256";
  target.value = newAsarHeaderHash;
  entry.bin = Buffer.from(JSON.stringify(list));
  resource.outputResource(executable);
  fs.writeFileSync(executablePath, Buffer.from(executable.generate()));
}

async function sealPackagedIntegrity({
  resourcesDir,
  executablePath,
  feed,
  publisherNames,
  allowUnverified,
}) {
  const asarPath = path.join(resourcesDir, "app.asar");
  const files = collectResourceHashes(resourcesDir);
  const manifest = {
    version: 1,
    mode: "packaged",
    files,
    update: buildUpdateConfig(feed, publisherNames, { allowUnverified }),
  };

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "modulus-asar-"));
  const tmpAsar = `${asarPath}.tmp`;
  try {
    asar.uncache(asarPath);
    asar.extractAll(asarPath, tmpDir);
    fs.writeFileSync(
      path.join(tmpDir, "integrity-manifest.json"),
      JSON.stringify(manifest, null, 2),
      "utf8",
    );
    await asar.createPackage(tmpDir, tmpAsar);
    asar.uncache(asarPath);
    fs.rmSync(asarPath, { force: true });
    fs.renameSync(tmpAsar, asarPath);
    asar.uncache(asarPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(tmpAsar, { force: true });
  }

  const { header } = await readAsarHeader(asarPath);
  const headerHash = crypto.createHash("sha256").update(header).digest("hex");
  replaceExeAsarIntegrity(executablePath, headerHash);
  return { fileCount: Object.keys(files).length, headerHash };
}

module.exports = {
  collectResourceHashes,
  buildUpdateConfig,
  replaceExeAsarIntegrity,
  sealPackagedIntegrity,
};
