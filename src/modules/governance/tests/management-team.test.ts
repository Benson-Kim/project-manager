import { describe, expect, it } from "vitest";
import {
  PRINCE2_BOARD_ROLES,
  PRINCE2_ROLE_RESPONSIBILITIES,
  UNFILLED_SEAT,
  managementTeamRoles,
} from "../domain/project-board";
import { summariseTolerance, type ToleranceSubject } from "../domain/tolerance-calc";
import { buildReportDraftFromRegisters, emptySources } from "../domain/report-prefill";

/**
 * The initiation documentation's management team table and a stage's tolerance line are built
 * from what the project already holds, so both are read here from live-shaped rows rather than
 * from anything the report invents.
 */

const assignee = (role: string, personName: string, userId: number | null = null) => ({
  role,
  personName,
  userId,
});

const rows = (...people: ReturnType<typeof assignee>[]) =>
  people.map((person) => ({
    Role: person.role,
    PersonName: person.personName,
    UserId: person.userId,
  }));

describe("managementTeamRoles", () => {
  it("keeps one line per seat the method names, in the order a board is read out", () => {
    const lines = managementTeamRoles([]);
    expect(lines.map((line) => line.role)).toEqual([...PRINCE2_BOARD_ROLES]);
  });

  it("names whoever holds a seat", () => {
    const lines = managementTeamRoles(rows(assignee("Executive", "Ada Nyambura", 4)));
    expect(lines.find((line) => line.role === "Executive")?.name).toBe("Ada Nyambura");
  });

  it("reads a title whatever its spacing or case", () => {
    const lines = managementTeamRoles(rows(assignee("  senior USER ", "Juma Otieno")));
    expect(lines.find((line) => line.role === "Senior User")?.name).toBe("Juma Otieno");
  });

  it("lists everyone holding the same seat", () => {
    const lines = managementTeamRoles(
      rows(
        assignee("Project Assurance", "Ruth Wafula"),
        assignee("Project Assurance", "Sam Kuria"),
      ),
    );
    expect(lines.find((line) => line.role === "Project Assurance")?.name).toBe(
      "Ruth Wafula, Sam Kuria",
    );
  });

  it("shows a seat nobody holds rather than dropping it", () => {
    const lines = managementTeamRoles(rows(assignee("Executive", "Ada Nyambura")));
    expect(lines.find((line) => line.role === "Change Authority")?.name).toBe(UNFILLED_SEAT);
  });

  it("gives every seat its responsibilities", () => {
    for (const line of managementTeamRoles([])) {
      expect(line.responsibilities).toBe(
        PRINCE2_ROLE_RESPONSIBILITIES[line.role as keyof typeof PRINCE2_ROLE_RESPONSIBILITIES],
      );
      expect(line.responsibilities.length).toBeGreaterThan(0);
    }
  });

  it("ignores a title that is not one of the method's", () => {
    const lines = managementTeamRoles(rows(assignee("Business Analyst", "Nia Mwangi")));
    expect(lines.every((line) => line.name === UNFILLED_SEAT)).toBe(true);
  });
});

describe("the initiation documentation's management team section", () => {
  it("prints the roles the sources carry", () => {
    const sources = {
      ...emptySources("Shoreline"),
      roles: managementTeamRoles(rows(assignee("Executive", "Ada Nyambura"))),
    };
    const draft = buildReportDraftFromRegisters("PID", sources);
    const printed = JSON.stringify(draft);
    expect(printed).toContain("Ada Nyambura");
    expect(printed).toContain("Executive");
  });

  it("is empty when the project has no team at all", () => {
    const draft = buildReportDraftFromRegisters("PID", emptySources("Shoreline"));
    expect(JSON.stringify(draft)).not.toContain("Ada Nyambura");
  });
});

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

describe("summariseTolerance", () => {
  it("says nothing at all when nothing has been set and nothing has happened", () => {
    expect(summariseTolerance(subject())).toBeNull();
  });

  it("reads a stage that finished inside the days allowed", () => {
    const summary = summariseTolerance(
      subject({
        plannedEnd: new Date(2026, 0, 31),
        forecastEnd: new Date(2026, 1, 3),
        timePlusDays: 7,
      }),
    );
    expect(summary).toContain("ending 3 days later than planned");
    expect(summary).toContain("within the 7 days allowed");
    expect(summary).toContain("Overall Green.");
  });

  it("counts a single day in the singular", () => {
    const summary = summariseTolerance(
      subject({
        plannedEnd: new Date(2026, 0, 31),
        forecastEnd: new Date(2026, 1, 1),
        timePlusDays: 1,
      }),
    );
    expect(summary).toContain("ending 1 day later than planned");
    expect(summary).toContain("80% or more of the 1 day allowed");
  });

  it("calls for an exception report once the days allowed are past", () => {
    const summary = summariseTolerance(
      subject({
        plannedEnd: new Date(2026, 0, 31),
        forecastEnd: new Date(2026, 1, 20),
        timePlusDays: 7,
      }),
    );
    expect(summary).toContain("past the 7 days allowed");
    expect(summary).toContain("an exception report is due");
  });

  it("says plainly that cost cannot be read while no forecast spend is held", () => {
    const summary = summariseTolerance(subject({ baselineBudget: 50000, costPlusPct: 10 }));
    expect(summary).toContain("no forecast spend is recorded");
    expect(summary).not.toMatch(/\d+\.\d\d/);
  });

  it("leaves cost out entirely when the board has set no budget and no cost allowance", () => {
    const summary = summariseTolerance(
      subject({
        plannedEnd: new Date(2026, 0, 31),
        forecastEnd: new Date(2026, 0, 31),
        timePlusDays: 5,
      }),
    );
    expect(summary).not.toContain("Cost:");
    expect(summary).toContain("ending on the planned date");
  });

  it("carries the board's own reading through to the overall one", () => {
    const summary = summariseTolerance(subject({ manualStatus: "Red" }));
    expect(summary).toContain("The board's own reading is Red.");
    expect(summary).toContain("Overall Red: an exception report is due.");
  });

  it("reads a forecast spend against the money allowed when one exists", () => {
    const summary = summariseTolerance(
      subject({ baselineBudget: 1000, forecastCost: 1150, costPlusPct: 10 }),
    );
    expect(summary).toContain("forecast 150.00 above the stage budget");
    expect(summary).toContain("past the 100.00 allowed");
  });
});
