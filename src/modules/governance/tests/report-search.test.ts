import { describe, expect, it } from "vitest";
import { reportMatches } from "../domain/report-search";
import { testReport } from "./report-fixture";

/** The reports list's keyword box: a reader types what they remember, in any order. */
describe("searching reports", () => {
  const report = testReport("HGR", {
    title: "Week 49 highlight",
    ownerName: "Grace Mwangi",
    stageName: "Build",
    workPackages: [{ id: 3, name: "Workload migration" }],
    releaseState: "Final",
  });

  it("finds a report by any of what it carries", () => {
    for (const query of [
      "week 49",
      "highlight report",
      "hgr",
      "Atlas-HGR-0001",
      "grace",
      "build",
      "workload",
      "final",
      "2026-12-09",
      "A Author",
    ]) {
      expect(reportMatches(report, query), query).toBe(true);
    }
  });

  it("needs every word, in any order and any case", () => {
    expect(reportMatches(report, "MIGRATION final")).toBe(true);
    expect(reportMatches(report, "migration draft")).toBe(false);
  });

  it("shows everything for an empty box, and nothing for a word it lacks", () => {
    expect(reportMatches(report, "   ")).toBe(true);
    expect(reportMatches(report, "exception")).toBe(false);
  });
});
