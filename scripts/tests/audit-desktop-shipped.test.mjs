import { describe, expect, it } from "vitest";
import { shippedAdvisories } from "../audit-desktop-shipped.mjs";

const report = (vulnerabilities) => ({ vulnerabilities });

describe("shippedAdvisories", () => {
  it("reports a high advisory in a package that ships in the installer", () => {
    expect(shippedAdvisories(report({ electron: { severity: "high" } }))).toEqual([
      "electron: high",
    ]);
  });

  it("reports a critical advisory", () => {
    expect(shippedAdvisories(report({ "electron-updater": { severity: "critical" } }))).toEqual([
      "electron-updater: critical",
    ]);
  });

  it("ignores a high advisory in a package that does not ship", () => {
    expect(shippedAdvisories(report({ braces: { severity: "high" } }))).toEqual([]);
  });

  it("ignores advisories below high", () => {
    expect(
      shippedAdvisories(
        report({ electron: { severity: "moderate" }, esbuild: { severity: "low" } }),
      ),
    ).toEqual([]);
  });

  it("passes an empty or malformed report", () => {
    expect(shippedAdvisories({})).toEqual([]);
    expect(shippedAdvisories(null)).toEqual([]);
    expect(shippedAdvisories(report({ electron: null }))).toEqual([]);
  });
});
