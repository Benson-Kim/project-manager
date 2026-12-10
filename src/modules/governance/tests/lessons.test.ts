import { describe, expect, it } from "vitest";
import {
  createLessonInput,
  lessonRowSchema,
  portfolioLessonRowSchema,
  updateLessonInput,
} from "../schemas/lesson";

const lessonRow = {
  LessonId: 9,
  ProjectId: 2,
  StageId: 4,
  StageName: "Initiation",
  DateLogged: "2026-03-02",
  LoggedBy: "Ada Mwangi",
  Audience: "Project",
  Polarity: "Negative",
  EventText: "The supplier's test environment was not ready for the first review.",
  EffectText: "The review slipped by a week.",
  CausesTrigger: "The environment was never written into the supplier's statement of work.",
  EarlyWarnings: "The supplier missed two readiness calls.",
  IdentifiedAsRisk: true,
  RiskIssueId: 11,
  RiskIssueDescription: "Supplier readiness",
  Recommendations: "Name the environment in the statement of work before the contract is signed.",
  ActionOwner: "Procurement lead",
  ActionStatus: "Open",
  RowVer: 12,
};

const portfolioRow = {
  ...lessonRow,
  ProjectName: "Finance platform",
  RiskIssueDescription: undefined,
};

const createInput = {
  projectId: 2,
  dateLogged: "2026-03-02",
  loggedBy: "Ada Mwangi",
  eventText: "The supplier's test environment was not ready.",
  recommendations: "Name the environment in the statement of work.",
  stageId: 4,
  audience: "Project" as const,
  polarity: "Negative" as const,
  effectText: "The review slipped by a week.",
  causesTrigger: "A gap in the statement of work.",
  earlyWarnings: "Two missed readiness calls.",
  identifiedAsRisk: true,
  riskIssueId: 11,
  actionOwner: "Procurement lead",
  actionStatus: "Open" as const,
};

describe("lessonRowSchema", () => {
  it("maps the proc's columns to the view's shape", () => {
    const row = lessonRowSchema.parse(lessonRow);
    expect(row.lessonId).toBe(9);
    expect(row.projectId).toBe(2);
    expect(row.stageId).toBe(4);
    expect(row.stageName).toBe("Initiation");
    expect(row.dateLogged).toBeInstanceOf(Date);
    expect(row.loggedBy).toBe("Ada Mwangi");
    expect(row.audience).toBe("Project");
    expect(row.polarity).toBe("Negative");
    expect(row.identifiedAsRisk).toBe(true);
    expect(row.riskIssueId).toBe(11);
    expect(row.riskIssueDescription).toBe("Supplier readiness");
    expect(row.actionOwner).toBe("Procurement lead");
    expect(row.actionStatus).toBe("Open");
    expect(row.rowVer).toBe(12);
  });

  it("reads a BIT handed back as 0 or 1 as a boolean", () => {
    expect(lessonRowSchema.parse({ ...lessonRow, IdentifiedAsRisk: 1 }).identifiedAsRisk).toBe(
      true,
    );
    expect(lessonRowSchema.parse({ ...lessonRow, IdentifiedAsRisk: 0 }).identifiedAsRisk).toBe(
      false,
    );
  });

  it("reads an empty join as nothing, not as an empty line", () => {
    const row = lessonRowSchema.parse({
      ...lessonRow,
      StageName: "",
      RiskIssueDescription: "",
      ActionOwner: "",
    });
    expect(row.stageName).toBeNull();
    expect(row.riskIssueDescription).toBeNull();
    expect(row.actionOwner).toBeNull();
  });

  it("keeps a lesson that is tied to nothing", () => {
    const row = lessonRowSchema.parse({
      ...lessonRow,
      StageId: null,
      StageName: null,
      RiskIssueId: null,
      RiskIssueDescription: null,
      EffectText: null,
      CausesTrigger: null,
      EarlyWarnings: null,
      ActionOwner: null,
      IdentifiedAsRisk: false,
    });
    expect(row.stageId).toBeNull();
    expect(row.stageName).toBeNull();
    expect(row.riskIssueId).toBeNull();
    expect(row.effectText).toBeNull();
    expect(row.causesTrigger).toBeNull();
    expect(row.earlyWarnings).toBeNull();
    expect(row.actionOwner).toBeNull();
    expect(row.identifiedAsRisk).toBe(false);
  });

  it("refuses an audience the check constraint does not allow", () => {
    expect(() => lessonRowSchema.parse({ ...lessonRow, Audience: "Everyone" })).toThrow();
  });

  it("refuses a polarity the check constraint does not allow", () => {
    expect(() => lessonRowSchema.parse({ ...lessonRow, Polarity: "Neutral" })).toThrow();
  });

  it("refuses an action status the check constraint does not allow", () => {
    expect(() => lessonRowSchema.parse({ ...lessonRow, ActionStatus: "Embedding" })).toThrow();
  });

  it("accepts every audience the check constraint allows", () => {
    for (const audience of ["Project", "User", "Supplier", "Corporate", "Programme"])
      expect(lessonRowSchema.parse({ ...lessonRow, Audience: audience }).audience).toBe(audience);
  });

  it("accepts every action status the check constraint allows", () => {
    for (const status of ["Open", "In Progress", "Embedded", "Closed"])
      expect(lessonRowSchema.parse({ ...lessonRow, ActionStatus: status }).actionStatus).toBe(
        status,
      );
  });
});

describe("portfolioLessonRowSchema", () => {
  it("carries the project's name, which is what makes it a library", () => {
    const row = portfolioLessonRowSchema.parse(portfolioRow);
    expect(row.projectName).toBe("Finance platform");
    expect(row.lessonId).toBe(9);
    expect(row.polarity).toBe("Negative");
  });

  it("refuses a row with no project name, which the proc never returns", () => {
    expect(() => portfolioLessonRowSchema.parse({ ...portfolioRow, ProjectName: null })).toThrow();
  });
});

describe("createLessonInput", () => {
  it("lands every optional field as null, never undefined", () => {
    const parsed = createLessonInput.parse({
      ...createInput,
      stageId: undefined,
      riskIssueId: undefined,
      effectText: undefined,
      causesTrigger: undefined,
      earlyWarnings: undefined,
      actionOwner: undefined,
    });
    expect(parsed.stageId).toBeNull();
    expect(parsed.riskIssueId).toBeNull();
    expect(parsed.effectText).toBeNull();
    expect(parsed.causesTrigger).toBeNull();
    expect(parsed.earlyWarnings).toBeNull();
    expect(parsed.actionOwner).toBeNull();
  });

  it("reads an empty box, and one holding only spaces, as nothing", () => {
    const parsed = createLessonInput.parse({
      ...createInput,
      effectText: "",
      causesTrigger: "   ",
      earlyWarnings: "\n",
      actionOwner: "",
    });
    expect(parsed.effectText).toBeNull();
    expect(parsed.causesTrigger).toBeNull();
    expect(parsed.earlyWarnings).toBeNull();
    expect(parsed.actionOwner).toBeNull();
  });

  it("trims the owner's name but keeps the long text as it was typed", () => {
    const parsed = createLessonInput.parse({
      ...createInput,
      actionOwner: "  Procurement lead  ",
      effectText: "  The review slipped.  ",
    });
    expect(parsed.actionOwner).toBe("Procurement lead");
    expect(parsed.effectText).toBe("  The review slipped.  ");
  });

  it("reads the date the form sends as a date", () => {
    expect(createLessonInput.parse(createInput).dateLogged).toBeInstanceOf(Date);
  });

  it("refuses a lesson with no event, no recommendation or nobody logging it", () => {
    expect(() => createLessonInput.parse({ ...createInput, eventText: "   " })).toThrow();
    expect(() => createLessonInput.parse({ ...createInput, recommendations: "" })).toThrow();
    expect(() => createLessonInput.parse({ ...createInput, loggedBy: " " })).toThrow();
  });

  it("refuses an audience, polarity or action status outside the check constraints", () => {
    expect(() => createLessonInput.parse({ ...createInput, audience: "Everyone" })).toThrow();
    expect(() => createLessonInput.parse({ ...createInput, polarity: "Neutral" })).toThrow();
    expect(() => createLessonInput.parse({ ...createInput, actionStatus: "Done" })).toThrow();
  });
});

describe("updateLessonInput", () => {
  it("carries the row version the proc checks", () => {
    const parsed = updateLessonInput.parse({
      ...createInput,
      projectId: undefined,
      lessonId: 9,
      rowVer: 12,
    });
    expect(parsed.lessonId).toBe(9);
    expect(parsed.rowVer).toBe(12);
    expect(parsed.actionStatus).toBe("Open");
  });

  it("refuses an update with no lesson to update", () => {
    expect(() => updateLessonInput.parse({ ...createInput, rowVer: 12 })).toThrow();
  });
});
