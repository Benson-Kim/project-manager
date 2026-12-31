const { assertClientLicensing } = require("./licensing.cjs");

const BETA_APP_ID = "com.eliandigitalsolutions.modulus.beta";

/** @param {NodeJS.ProcessEnv} env */
function isBetaChannel(env) {
  const channel = (env.PM_CHANNEL || "").trim();
  if (channel !== "" && channel !== "beta") {
    throw new Error(`PM_CHANNEL must be empty or "beta", not "${channel}".`);
  }
  return channel === "beta";
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {{ enforce: boolean, version: string, full: boolean, client?: "off" | "enforce" }} build
 */
function channelConfig(env, { enforce, version, full, client = "off" }) {
  const beta = isBetaChannel(env);
  if (!beta) assertClientLicensing(client, enforce);
  if (beta && !enforce) {
    throw new Error('PM_CHANNEL="beta" needs PM_LICENSING="enforce", so a beta build always expires.');
  }
  const productName = beta ? "Modulus Beta" : "Modulus";
  const installerName = `${beta ? "Modulus-Beta" : "Modulus"}-Setup-${full ? "Full-" : ""}${version}.exe`;
  const builderArgs = beta
    ? [
        // Each is one argv element to electron-builder (no shell), so a value with a space needs
        // no quoting. Embedding quotes made NSIS receive a literal `"Modulus Beta"` and emit
        // `Name ""Modulus Beta""`, which it reads as four tokens and refuses.
        `-c.appId=${BETA_APP_ID}`,
        `-c.productName=${productName}`,
        `-c.nsis.shortcutName=${productName}`,
        `-c.win.artifactName=${installerName}`,
      ]
    : [];
  // The package name names the updater's download cache, which a beta must not share.
  const manifest = beta ? { name: "modulus-beta", channel: "beta" } : {};
  const feedFile = beta ? "beta.yml" : "latest.yml";
  return { beta, productName, installerName, builderArgs, manifest, feedFile };
}

module.exports = { channelConfig, isBetaChannel };
