import { describe, expect, it } from "vitest";
import {
  createFollowOnActionInput,
  createProjectBenefitInput,
  createQualityRecordInput,
  followOnActionRowSchema,
  projectBenefitRowSchema,
  qualityRecordRowSchema,
  reviewOfProductsRowSchema,
  updateQualityRecordInput,
} from "../schemas/quality-benefits";

const qualityRow = {
  QualityRecordId: 7,
  ProjectId: 2,
  KeyDeliverableId: 11,
  ProductName: "Requirements baseline",
  StageId: 4,
  StageName: "Initiation",
  QualityMethod: "Peer review",
  QualityCriteria: "Every requirement traces to an objective.",
  PlannedDate: "2026-02-10",
  CompletedDate: "2026-02-14",
  ReviewerStakeholderId: 3,
  ReviewerName: "Ada Mwangi",
  ApproverStakeholderId: null,
  ApproverName: null,
  Result: "Passed",
  ApprovalDate: null,
  ApprovalNotes: null,
  OffSpecIssueId: null,
  EvidenceAttachmentId: null,
  RowVer: 12,
};

const benefitRow = {
  BenefitId: 5,
  ProjectId: 2,
  ObjectiveId: 9,
  ObjectiveText: "Cut the monthly close to three days.",
  Title: "Faster monthly close",
  Category: "Operational",
  OwnerStakeholderId: 3,
  OwnerName: "Ada Mwangi",
  BaselineValue: "7 days",
  TargetValue: "3 days",
  AchievedToDate: "4 days",
  ResidualExpected: "1 day",
  NetBenefitNotes: null,
  MeasurementMethod: "Close calendar",
  NextReviewDate: "2026-06-30",
  Status: "In Progress",
  RowVer: 4,
};

const followOnRow = {
  FollowOnActionId: 6,
  ProjectId: 2,
  StageId: 4,
  StageName: "Initiation",
  RiskIssueId: 8,
  IssueDescription: "Supplier licence renewal outstanding.",
  Title: "Renew the supplier licence",
  Description: null,
  AssignedOwner: "Operations",
  TargetDate: "2026-07-15",
  Status: "Assigned",
  HandoverNotes: null,
  RowVer: 2,
};

const qualityInput = {
  projectId: 2,
  keyDeliverableId: 11,
  qualityMethod: "Peer review",
  result: "Passed" as const,
  plannedDate: "2026-02-10",
  completedDate: "2026-02-14",
};

describe("qualityRecordRowSchema", () => {
  it("renames the proc's columns to the view's names", () => {
    const row = qualityRecordRowSchema.parse(qualityRow);
    expect(row.qualityRecordId).toBe(7);
    expect(row.keyDeliverableId).toBe(11);
    expect(row.productName).toBe("Requirements baseline");
    expect(row.qualityMethod).toBe("Peer review");
    expect(row.result).toBe("Passed");
    expect(row.plannedDate).toBeInstanceOf(Date);
    expect(row.rowVer).toBe(12);
  });

  it("reads an empty reviewer or approver name as nobody named", () => {
    const row = qualityRecordRowSchema.parse({
      ...qualityRow,
      ReviewerName: "",
      ApproverStakeholderId: 5,
      ApproverName: "",
    });
    expect(row.reviewerName).toBeNull();
    expect(row.approverName).toBeNull();
  });

  it("keeps a null reviewer name null", () => {
    const row = qualityRecordRowSchema.parse({ ...qualityRow, ReviewerName: null });
    expect(row.reviewerName).toBeNull();
  });

  it("rejects a result the check constraint does not allow", () => {
    expect(() => qualityRecordRowSchema.parse({ ...qualityRow, Result: "Rejected" })).toThrow();
  });
});

describe("reviewOfProductsRowSchema", () => {
  it("names the roll-up's counts for the report that prints them", () => {
    const row = reviewOfProductsRowSchema.parse({
      KeyDeliverableId: 11,
      ProductName: "Requirements baseline",
      QualityRecordsPlanned: 4,
      QualityRecordsCompleted: 3,
      ApprovalRecords: 2,
      OffSpecifications: 1,
    });
    expect(row).toEqual({
      keyDeliverableId: 11,
      productName: "Requirements baseline",
      planned: 4,
      completed: 3,
      approvals: 2,
      offSpecifications: 1,
    });
  });

  it("rejects a negative count", () => {
    expect(() =>
      reviewOfProductsRowSchema.parse({
        KeyDeliverableId: 11,
        ProductName: null,
        QualityRecordsPlanned: -1,
        QualityRecordsCompleted: 0,
        ApprovalRecords: 0,
        OffSpecifications: 0,
      }),
    ).toThrow();
  });
});

describe("createQualityRecordInput", () => {
  it("accepts a check completed on or after the day it was planned", () => {
    expect(createQualityRecordInput.parse(qualityInput).completedDate).toBeInstanceOf(Date);
    expect(
      createQualityRecordInput.parse({ ...qualityInput, completedDate: "2026-02-10" })
        .completedDate,
    ).toBeInstanceOf(Date);
  });

  it("refuses a check completed before it was planned", () => {
    const result = createQualityRecordInput.safeParse({
      ...qualityInput,
      completedDate: "2026-02-09",
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.path).toEqual(["completedDate"]);
  });

  it("leaves the refinement alone when either date is missing", () => {
    expect(createQualityRecordInput.safeParse({ ...qualityInput, plannedDate: null }).success).toBe(
      true,
    );
    expect(
      createQualityRecordInput.safeParse({ ...qualityInput, completedDate: null }).success,
    ).toBe(true);
  });

  it("turns empty criteria into null rather than an empty string", () => {
    expect(
      createQualityRecordInput.parse({ ...qualityInput, qualityCriteria: "" }).qualityCriteria,
    ).toBeNull();
    expect(
      createQualityRecordInput.parse({ ...qualityInput, qualityCriteria: "   " }).qualityCriteria,
    ).toBeNull();
  });

  it("turns a missing date or picker choice into null", () => {
    const parsed = createQualityRecordInput.parse({
      projectId: 2,
      keyDeliverableId: 11,
      qualityMethod: "Peer review",
      result: "Planned" as const,
    });
    expect(parsed.plannedDate).toBeNull();
    expect(parsed.completedDate).toBeNull();
    expect(parsed.stageId).toBeNull();
    expect(parsed.reviewerStakeholderId).toBeNull();
  });

  it("refuses a blank quality method", () => {
    expect(
      createQualityRecordInput.safeParse({ ...qualityInput, qualityMethod: "   " }).success,
    ).toBe(false);
  });
});

describe("updateQualityRecordInput", () => {
  const updateInput = {
    qualityRecordId: 7,
    rowVer: 12,
    keyDeliverableId: 11,
    qualityMethod: "Peer review",
    result: "Passed" as const,
    plannedDate: "2026-02-10",
    completedDate: "2026-02-14",
  };

  it("carries the same refinement as the create input", () => {
    expect(updateQualityRecordInput.safeParse(updateInput).success).toBe(true);
    const result = updateQualityRecordInput.safeParse({
      ...updateInput,
      completedDate: "2026-02-09",
    });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.path).toEqual(["completedDate"]);
  });

  it("requires the row version the edit was made against", () => {
    expect(updateQualityRecordInput.safeParse({ ...updateInput, rowVer: undefined }).success).toBe(
      false,
    );
  });
});

describe("projectBenefitRowSchema", () => {
  it("renames the proc's columns to the view's names", () => {
    const row = projectBenefitRowSchema.parse(benefitRow);
    expect(row.benefitId).toBe(5);
    expect(row.title).toBe("Faster monthly close");
    expect(row.category).toBe("Operational");
    expect(row.objectiveText).toBe("Cut the monthly close to three days.");
    expect(row.nextReviewDate).toBeInstanceOf(Date);
  });

  it("reads an empty owner name as nobody named", () => {
    expect(projectBenefitRowSchema.parse({ ...benefitRow, OwnerName: "" }).ownerName).toBeNull();
  });

  it("rejects a status the check constraint does not allow", () => {
    expect(() => projectBenefitRowSchema.parse({ ...benefitRow, Status: "Done" })).toThrow();
  });
});

describe("createProjectBenefitInput", () => {
  const benefitInput = {
    projectId: 2,
    title: "Faster monthly close",
    category: "Operational" as const,
    status: "Planned" as const,
  };

  it("turns empty values and notes into null", () => {
    const parsed = createProjectBenefitInput.parse({
      ...benefitInput,
      baselineValue: "",
      targetValue: "   ",
      netBenefitNotes: "",
      measurementMethod: "  ",
    });
    expect(parsed.baselineValue).toBeNull();
    expect(parsed.targetValue).toBeNull();
    expect(parsed.netBenefitNotes).toBeNull();
    expect(parsed.measurementMethod).toBeNull();
  });

  it("trims a value it keeps", () => {
    expect(
      createProjectBenefitInput.parse({ ...benefitInput, targetValue: "  3 days  " }).targetValue,
    ).toBe("3 days");
  });

  it("refuses a blank title", () => {
    expect(createProjectBenefitInput.safeParse({ ...benefitInput, title: "   " }).success).toBe(
      false,
    );
  });
});

describe("followOnActionRowSchema", () => {
  it("renames the proc's columns to the view's names", () => {
    const row = followOnActionRowSchema.parse(followOnRow);
    expect(row.followOnActionId).toBe(6);
    expect(row.stageName).toBe("Initiation");
    expect(row.issueDescription).toBe("Supplier licence renewal outstanding.");
    expect(row.status).toBe("Assigned");
    expect(row.targetDate).toBeInstanceOf(Date);
  });

  it("rejects a status the check constraint does not allow", () => {
    expect(() => followOnActionRowSchema.parse({ ...followOnRow, Status: "Closed" })).toThrow();
  });
});

describe("createFollowOnActionInput", () => {
  it("turns an empty owner, description and handover note into null", () => {
    const parsed = createFollowOnActionInput.parse({
      projectId: 2,
      title: "Renew the supplier licence",
      status: "Open" as const,
      assignedOwner: "",
      description: "   ",
      handoverNotes: "",
    });
    expect(parsed.assignedOwner).toBeNull();
    expect(parsed.description).toBeNull();
    expect(parsed.handoverNotes).toBeNull();
    expect(parsed.targetDate).toBeNull();
    expect(parsed.stageId).toBeNull();
    expect(parsed.riskIssueId).toBeNull();
  });
});
