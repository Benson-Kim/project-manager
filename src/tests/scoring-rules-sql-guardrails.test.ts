import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { governance } from "@/lib/messages/governance";
import {
  HEALTH_AREAS,
  HEALTH_CAUSES,
  HIGH_BURN_PCT,
  OVER_BURN_PCT,
} from "@/modules/governance/schemas/portfolio";
import { STATUS_COMPLETION } from "@/modules/key-deliverables/schemas/wbs";

const code = (path: string) =>
  readFileSync(path, "utf8")
    .replace(/--[^\n]*/g, "")
    .replace(/\s+/g, " ");

/** Settings > Progress and health says what the database works by. */
describe("progress and health rules shown in Settings", () => {
  it("counts exactly the statuses the database counts, at the same percent", () => {
    const body = code("db/procs/key-deliverable/ufn_KeyDeliverable_ProgressFor.sql");
    const rule = /CASE kd\.\[Status\] (.*?) ELSE 0e0 END/.exec(body)?.[1] ?? "";
    const found = [...rule.matchAll(/WHEN N'([^']+)' THEN (\d+)e0/g)].map((m) => ({
      status: m[1],
      percent: Number(m[2]),
    }));
    expect(found).toEqual(STATUS_COMPLETION);
  });

  it("puts every health cause in one area, under the colour the database gives it", () => {
    const red = HEALTH_AREAS.flatMap((a): string[] => [...a.red]);
    const amber = HEALTH_AREAS.flatMap((a): string[] => [...a.amber]);
    expect([...red, ...amber].sort()).toEqual([...HEALTH_CAUSES].sort());
    const body = code("db/procs/project/usp_Project_HealthCauses.sql");
    const reds = /c\.Cause IN \(([^)]*)\) THEN 'Red' ELSE 'Amber'/.exec(body)?.[1] ?? "";
    expect([...reds.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()).toEqual(red.sort());
  });

  it("gives Green only to a project with something to measure", () => {
    const body = code("db/procs/project/ufn_Project_HealthMetrics.sql");
    expect(body).toContain("WHEN m.HasRegisterMeasure = 1 THEN 'Green' END");
    expect(body).not.toContain("ELSE 'Green'");
  });

  it("names the budget limits the health colour uses", () => {
    const body = code("db/procs/project/ufn_Project_HealthMetrics.sql");
    expect(body).toContain("m.BurnPct > 100 THEN 'Red'");
    const burn = /m\.BurnPct > (\d+) OR m\.OpenHighRisksCount/.exec(body)?.[1];
    const drift = /MAX\(x\.Amount\) \* 0\.(\d+)/.exec(body)?.[1];
    expect(governance.causes.kinds["high-burn"]).toContain(`${Number(burn)}%`);
    expect(governance.causes.kinds["budget-drift"]).toContain(`${Number(drift)}%`);
    expect(Number(burn)).toBe(HIGH_BURN_PCT);
    expect(body).toContain(`m.BurnPct > ${OVER_BURN_PCT} THEN`);
    const causes = code("db/procs/project/usp_Project_HealthCauses.sql");
    expect(causes).toContain(`@BurnPct > ${OVER_BURN_PCT} THEN 'over-budget'`);
    expect(causes).toContain(`WHERE @BurnPct > ${HIGH_BURN_PCT}`);
  });
});
