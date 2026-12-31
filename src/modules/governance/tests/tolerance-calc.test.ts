import { describe, expect, it } from "vitest";
import { governance } from "@/lib/messages/governance";
import {
  AMBER_AT,
  AMBER_AT_PCT,
  toleranceSentences,
  costAllowance,
  daysBetween,
  readDimension,
  readTolerance,
  worstStatus,
  type ToleranceSubject,
} from "../domain/tolerance-calc";

const subject = (over: Partial<ToleranceSubject> = {}): ToleranceSubject => ({
  plannedEnd: null,
  forecastEnd: null,
  baselineBudget: null,
  forecastCost: null,
  timePlusDays: null,
  timeMinusDays: null,
  costPlusPct: null,
  costMinusPct: null,
  costPlusAmount: null,
  costMinusAmount: null,
  manualStatus: null,
  ...over,
});

const date = (iso: string) => new Date(`${iso}T00:00:00`);

describe("daysBetween", () => {
  it("counts whole days forward and back", () => {
    expect(daysBetween(date("2026-01-01"), date("2026-01-11"))).toBe(10);
    expect(daysBetween(date("2026-01-11"), date("2026-01-01"))).toBe(-10);
    expect(daysBetween(date("2026-01-01"), date("2026-01-01"))).toBe(0);
  });

  it("is unaffected by the time of day", () => {
    expect(daysBetween(new Date("2026-01-01T23:30:00"), new Date("2026-01-02T00:30:00"))).toBe(1);
  });
});

describe("readDimension", () => {
  it("has no reading at all when the board set no allowance", () => {
    expect(readDimension(5, null, null)).toEqual({
      variance: 5,
      allowance: null,
      consumed: null,
      status: null,
    });
  });

  it("has no reading when there is no variance to read", () => {
    expect(readDimension(null, 10, 10).status).toBeNull();
  });

  it("is green below 80 per cent of the allowance", () => {
    expect(readDimension(7, 10, 10).status).toBe("Green");
    expect(readDimension(0, 10, 10).status).toBe("Green");
  });

  it("turns amber at exactly 80 per cent consumed", () => {
    const reading = readDimension(8, 10, 10);
    expect(reading.status).toBe("Amber");
    expect(reading.consumed).toBeCloseTo(0.8);
  });

  it("stays amber on the limit itself and turns red past it", () => {
    expect(readDimension(10, 10, 10).status).toBe("Amber");
    expect(readDimension(10.01, 10, 10).status).toBe("Red");
    expect(readDimension(11, 10, 10).status).toBe("Red");
  });

  it("reads a negative variance against the allowance for running early", () => {
    expect(readDimension(-9, 10, 20).status).toBe("Green");
    expect(readDimension(-18, 10, 20).status).toBe("Amber");
    expect(readDimension(-21, 10, 20).status).toBe("Red");
  });

  it("has no reading when only the other side has an allowance", () => {
    expect(readDimension(-5, 10, null).status).toBeNull();
    expect(readDimension(5, null, 10).status).toBeNull();
  });

  it("treats a zero allowance as no room at all", () => {
    expect(readDimension(0, 0, 0).status).toBe("Amber");
    expect(readDimension(1, 0, 0).status).toBe("Red");
    expect(readDimension(-1, 0, 0).status).toBe("Red");
  });

  it("ignores a negative allowance rather than inverting the reading", () => {
    expect(readDimension(5, -10, null).status).toBeNull();
  });
});

describe("costAllowance", () => {
  it("reads a percentage against the baseline", () => {
    expect(costAllowance(1000, 10, null)).toBe(100);
  });

  it("falls back to the cash figure when there is no baseline", () => {
    expect(costAllowance(null, 10, 250)).toBe(250);
    expect(costAllowance(null, 10, null)).toBeNull();
  });

  it("takes the tighter of the two when the board wrote both", () => {
    expect(costAllowance(1000, 10, 60)).toBe(60);
    expect(costAllowance(1000, 5, 60)).toBe(50);
  });

  it("has nothing to say when neither is set", () => {
    expect(costAllowance(1000, null, null)).toBeNull();
  });
});

describe("worstStatus", () => {
  it("picks the worst of those that exist", () => {
    expect(worstStatus("Green", "Amber", null)).toBe("Amber");
    expect(worstStatus("Red", "Green")).toBe("Red");
    expect(worstStatus(null, null)).toBeNull();
  });
});

describe("readTolerance", () => {
  it("reads nothing at all for a level with no plan and no allowances", () => {
    const reading = readTolerance(subject());
    expect(reading.overall).toBeNull();
    expect(reading.needsException).toBe(false);
  });

  it("reads time from the planned and forecast ends", () => {
    const reading = readTolerance(
      subject({
        plannedEnd: date("2026-03-31"),
        forecastEnd: date("2026-04-05"),
        timePlusDays: 10,
      }),
    );
    expect(reading.time.variance).toBe(5);
    expect(reading.time.status).toBe("Green");
    expect(reading.overall).toBe("Green");
  });

  it("goes red when the forecast end is past the days allowed", () => {
    const reading = readTolerance(
      subject({
        plannedEnd: date("2026-03-31"),
        forecastEnd: date("2026-04-15"),
        timePlusDays: 10,
      }),
    );
    expect(reading.time.status).toBe("Red");
    expect(reading.needsException).toBe(true);
  });

  it("reads cost from the baseline and the forecast", () => {
    const reading = readTolerance(
      subject({ baselineBudget: 1000, forecastCost: 1090, costPlusPct: 10 }),
    );
    expect(reading.cost.variance).toBe(90);
    expect(reading.cost.allowance).toBe(100);
    expect(reading.cost.status).toBe("Amber");
    expect(reading.needsException).toBe(true);
  });

  it("reads an underspend against the allowance for coming in low", () => {
    const reading = readTolerance(
      subject({ baselineBudget: 1000, forecastCost: 940, costMinusPct: 10 }),
    );
    expect(reading.cost.variance).toBe(-60);
    expect(reading.cost.status).toBe("Green");
  });

  it("takes the worst of time, cost and the board's own reading", () => {
    const reading = readTolerance(
      subject({
        plannedEnd: date("2026-03-31"),
        forecastEnd: date("2026-03-31"),
        timePlusDays: 10,
        manualStatus: "Red",
      }),
    );
    expect(reading.time.status).toBe("Green");
    expect(reading.overall).toBe("Red");
    expect(reading.needsException).toBe(true);
  });

  it("a board reading alone is the whole reading", () => {
    const reading = readTolerance(subject({ manualStatus: "Amber" }));
    expect(reading.time.status).toBeNull();
    expect(reading.cost.status).toBeNull();
    expect(reading.overall).toBe("Amber");
  });
});

describe("the words beside a tolerance reading", () => {
  const time = (actual: string, timePlusDays = 5) =>
    toleranceSentences(
      subject({ plannedEnd: date("2026-03-01"), forecastEnd: date(actual), timePlusDays }),
    );

  it.each([
    ["2026-03-04", 5, "within the 5 days allowed", "Overall Green."],
    ["2026-03-05", 5, "80% or more of the 5 days allowed", "an exception report is due"],
    ["2026-03-09", 10, "80% or more of the 10 days allowed", "an exception report is due"],
    ["2026-03-11", 10, "80% or more of the 10 days allowed", "an exception report is due"],
    ["2026-03-12", 10, "past the 10 days allowed", "an exception report is due"],
  ])("ending %s against %i days", (actual, allowed, clause, overall) => {
    const words = time(actual, allowed).join(" ");
    expect(words).toContain(clause);
    expect(words).toContain(overall);
  });

  it("claims no share of an allowance of zero days", () => {
    expect(time("2026-03-01", 0).join(" ")).toContain("within the 0 days allowed");
  });

  it("states the same share of a tolerance as the rule that turns it amber", () => {
    expect(readDimension(AMBER_AT * 100, 100, 100).status).toBe("Amber");
    expect(readDimension(AMBER_AT * 100 - 1, 100, 100).status).toBe("Green");
    expect(governance.stages.rag.exceptionHelp(AMBER_AT_PCT)).toContain(`${AMBER_AT * 100}%`);
  });

  it("asks for a report on the board's own amber, whatever the figures say", () => {
    expect(toleranceSentences(subject({ manualStatus: "Amber" })).join(" ")).toContain(
      "Overall Amber: an exception report is due.",
    );
  });
});
