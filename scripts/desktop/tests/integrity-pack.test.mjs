import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { buildUpdateConfig } = require("../integrity-pack.cjs");

const FEED = [{ provider: "github", owner: "acme", repo: "pm", releaseType: "release" }];
const OFF = { disabled: true, feed: null, publisherNames: [] };

describe("buildUpdateConfig", () => {
  it("bakes the feed and the subjects installed apps verify against", () => {
    expect(buildUpdateConfig(FEED, ["CN=Acme Ltd, O=Acme Ltd, C=KE"])).toEqual({
      disabled: false,
      feed: FEED[0],
      publisherNames: ["CN=Acme Ltd, O=Acme Ltd, C=KE"],
    });
  });

  it("keeps every subject, so a release signed by the next certificate is still accepted", () => {
    const config = buildUpdateConfig(FEED, ["CN=Old", "CN=New"]);
    expect(config.publisherNames).toEqual(["CN=Old", "CN=New"]);
  });

  it("switches updates off when there is no feed", () => {
    expect(buildUpdateConfig(null, ["CN=Acme"])).toEqual(OFF);
    expect(buildUpdateConfig([], ["CN=Acme"])).toEqual(OFF);
  });

  // The state 1.0.29 and 1.0.30 shipped in: a feed was baked with no subject, so every
  // installed app refused its own updates and had to be replaced by hand on each PC.
  it("refuses a feed with no publisher subject", () => {
    expect(() => buildUpdateConfig(FEED, [])).toThrow(/no publisher subject/);
    expect(() => buildUpdateConfig(FEED, undefined)).toThrow(/no publisher subject/);
    expect(() => buildUpdateConfig(FEED, ["", "  "])).toThrow(/no publisher subject/);
  });

  it("names every way out in the message, so the build says what to do next", () => {
    expect(() => buildUpdateConfig(FEED, [])).toThrow(/PM_PUBLISHER/);
    expect(() => buildUpdateConfig(FEED, [])).toThrow(/PM_UPDATE_FEED=off/);
    expect(() => buildUpdateConfig(FEED, [])).toThrow(/PM_ALLOW_UNSIGNED_RELEASE=true/);
  });

  it("bakes updates off, not on and unusable, when a release ships unsigned on purpose", () => {
    expect(buildUpdateConfig(FEED, [], { allowUnverified: true })).toEqual(OFF);
  });

  // What electron/updater.ts refuses to start on: enabled, with nothing to verify against.
  it("never produces an enabled configuration with no subject", () => {
    const publishers = [undefined, null, [], [""], ["CN=Acme"]];
    for (const feed of [null, [], FEED]) {
      for (const names of publishers) {
        for (const allowUnverified of [true, false]) {
          let config;
          try {
            config = buildUpdateConfig(feed, names, { allowUnverified });
          } catch {
            continue; // refused outright, which is the stronger answer
          }
          expect(config.disabled || config.publisherNames.length > 0).toBe(true);
        }
      }
    }
  });

  it("copies the feed, so a later edit to the build's own feed cannot reach the manifest", () => {
    const feed = [{ provider: "github", owner: "acme", repo: "pm" }];
    const config = buildUpdateConfig(feed, ["CN=Acme"]);
    feed[0].owner = "someone-else";
    expect(config.feed.owner).toBe("acme");
  });
});
