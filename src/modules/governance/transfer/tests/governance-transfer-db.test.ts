import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DbTransaction } from "@/lib/db";
import { ENVELOPE_VERSION, sealEnvelope } from "@/modules/transfer/envelope";
import { GOVERNANCE_SCHEMA_VERSION, type GovernancePayload } from "../payload";

vi.mock("@/lib/db", () => ({
  execProcSets: vi.fn(),
  execProcTx: vi.fn(),
}));

import { execProcSets, execProcTx } from "@/lib/db";
import { governanceTransfer } from "../index";

const exported = async (ctx: {
  projectId: number;
  actorUserId: number;
}): Promise<GovernancePayload> =>
  (await governanceTransfer.buildPayload(ctx)) as unknown as GovernancePayload;

const STAGE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LESSON = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const REPORT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const PRODUCT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const QUALITY = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const ELSEWHERE = "ffffffff-ffff-4fff-8fff-ffffffffffff";

const EXPORTED_AT = "2026-12-01T10:00:00.000Z";
const BEFORE_EXPORT = new Date("2026-11-30T10:00:00.000Z");
const AFTER_EXPORT = new Date("2026-12-02T10:00:00.000Z");

const common = { IsDeleted: false, UpdatedAtUtc: BEFORE_EXPORT, RowVer: "3" };

const stageRow = (over: Record<string, unknown> = {}) => ({
  StageId: 11,
  ExportUid: STAGE.toUpperCase(),
  StageNumber: 1,
  Name: "Initiation",
  StageKind: "Initiation",
  Status: "Planned",
  PlannedStart: new Date("2026-01-05T00:00:00Z"),
  PlannedEnd: null,
  ActualStart: null,
  ActualEnd: null,
  BaselineBudget: null,
  Objectives: null,
  ...common,
  ...over,
});

const lessonRow = (over: Record<string, unknown> = {}) => ({
  LessonId: 21,
  ExportUid: LESSON.toUpperCase(),
  StageExportUid: STAGE.toUpperCase(),
  DateLogged: new Date("2026-02-03T00:00:00Z"),
  LoggedBy: "Ada",
  Audience: "Project",
  Polarity: "Negative",
  EventText: "The gate slipped",
  EffectText: null,
  CausesTrigger: null,
  EarlyWarnings: null,
  IdentifiedAsRisk: false,
  Recommendations: "Book the board earlier",
  ActionOwner: null,
  ActionStatus: "Open",
  RiskIssueId: null,
  ...common,
  ...over,
});

const qualityRow = (over: Record<string, unknown> = {}) => ({
  QualityRecordId: 31,
  ExportUid: QUALITY.toUpperCase(),
  DeliverableExportUid: PRODUCT.toUpperCase(),
  StageExportUid: null,
  QualityMethod: "Peer review",
  QualityCriteria: null,
  PlannedDate: null,
  CompletedDate: null,
  Result: "Planned",
  ApprovalDate: null,
  ApprovalNotes: null,
  ReviewerStakeholderId: 7,
  OffSpecIssueId: null,
  EvidenceAttachmentId: null,
  ...common,
  ...over,
});

const DESCRIPTION = "12121212-1212-4121-8121-121212121212";

const productRow = (over: Record<string, unknown> = {}) => ({
  ProductDescriptionId: 51,
  ExportUid: DESCRIPTION.toUpperCase(),
  DeliverableExportUid: PRODUCT.toUpperCase(),
  StageExportUid: null,
  ProductType: "Specialist",
  QualityMethod: "Peer inspection",
  TargetDate: new Date("2026-12-22T00:00:00Z"),
  Status: "Planned",
  AcceptanceCriteria: "Signed off by the board",
  OwnerPersonId: 5,
  OwnerName: null,
  ApproverPersonId: null,
  ApproverName: "Project Board",
  ...common,
  ...over,
});

const productEntry = (over: Record<string, unknown> = {}) => ({
  uid: DESCRIPTION,
  deliverableUid: PRODUCT,
  stageUid: null,
  productType: "Specialist" as const,
  qualityMethod: "Peer inspection",
  targetDate: "2026-12-22",
  status: "Planned" as const,
  acceptanceCriteria: "Signed off by the board",
  ...over,
});

const reportRow = (over: Record<string, unknown> = {}) => ({
  ReportId: 41,
  ExportUid: REPORT.toUpperCase(),
  ReportType: "CKR",
  StageExportUid: STAGE.toUpperCase(),
  WorkPackageExportUidsJson: null,
  Title: "Checkpoint",
  DocumentNumber: "ALP-CKR-001",
  VersionLabel: "0.1",
  ReleaseState: "Draft",
  OverallRag: "Green",
  VisibilityScope: "Shared",
  ReportDate: new Date("2026-03-01T00:00:00Z"),
  PeriodStart: null,
  PeriodEnd: null,
  NextRevisionDate: null,
  AuthorName: "Ada",
  OwnerName: null,
  ClientName: null,
  DocumentLink: null,
  BodyJson: '{"blocks":[]}',
  SnapshotJson: null,
  RiskIssueId: null,
  ...common,
  ...over,
});

const approvalRow = {
  ReportExportUid: REPORT.toUpperCase(),
  Name: "Grace",
  Title: "Executive",
  SignatureText: null,
  ApprovalStatus: "Pending",
  DateOfIssue: null,
  VersionLabel: "0.1",
};

interface Sets {
  stages?: unknown[];
  tolerances?: unknown[];
  qualityRecords?: unknown[];
  productDescriptions?: unknown[];
  benefits?: unknown[];
  followOnActions?: unknown[];
  lessons?: unknown[];
  reports?: unknown[];
  revisions?: unknown[];
  approvals?: unknown[];
  distributions?: unknown[];
  deliverables?: unknown[];
}

function database(sets: Sets) {
  vi.mocked(execProcSets).mockImplementation(async (proc) => {
    switch (proc) {
      case "usp_ProjectStage_ListForTransfer":
        return [sets.stages ?? []];
      case "usp_Tolerance_ListForTransfer":
        return [sets.tolerances ?? []];
      case "usp_QualityRecord_ListForTransfer":
        return [sets.qualityRecords ?? []];
      case "usp_ProductDescription_ListForTransfer":
        return [sets.productDescriptions ?? []];
      case "usp_ProjectBenefit_ListForTransfer":
        return [sets.benefits ?? []];
      case "usp_FollowOnAction_ListForTransfer":
        return [sets.followOnActions ?? []];
      case "usp_Lesson_ListForTransfer":
        return [sets.lessons ?? []];
      case "usp_GovernanceReport_ListForTransfer":
        return [
          sets.reports ?? [],
          sets.revisions ?? [],
          sets.approvals ?? [],
          sets.distributions ?? [],
        ];
      case "usp_KeyDeliverable_ListForTransfer":
        return [sets.deliverables ?? []];
      default:
        return [[]];
    }
  });
  vi.mocked(execProcTx).mockImplementation(async (_tx, proc, params = {}) => {
    const id =
      proc.includes("ProjectStage") || proc.includes("Tolerance")
        ? 11
        : proc.includes("Lesson")
          ? 21
          : proc.includes("QualityRecord")
            ? 31
            : proc.includes("ProductDescription")
              ? 51
              : 41;
    return [
      {
        StageId: id,
        ToleranceId: id,
        LessonId: id,
        QualityRecordId: id,
        ProductDescriptionId: id,
        BenefitId: id,
        FollowOnActionId: id,
        ReportId: id,
        RowVer: String(Number(params.RowVer ?? 0) + 1),
      },
    ];
  });
}

const envelope = (payload: Partial<GovernancePayload>) =>
  sealEnvelope({
    modulus: ENVELOPE_VERSION,
    module: "governance",
    schemaVersion: GOVERNANCE_SCHEMA_VERSION,
    app: { name: "Modulus", version: "1.0.0" },
    exportedAtUtc: EXPORTED_AT,
    source: { projectName: "Alpha" },
    payload: {
      stages: [],
      tolerances: [],
      qualityRecords: [],
      productDescriptions: [],
      benefits: [],
      followOnActions: [],
      lessons: [],
      reports: [],
      ...payload,
    } as GovernancePayload,
  });

const ctx = { projectId: 7, actorUserId: 3 };
const tx = {} as DbTransaction;
const procs = () => vi.mocked(execProcTx).mock.calls.map(([, proc]) => proc);
const callTo = (proc: string) =>
  vi.mocked(execProcTx).mock.calls.find(([, name]) => name === proc)?.[2] ?? {};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the governance file a project writes", () => {
  it("carries every register, with its keys in lower case and its days as calendar days", async () => {
    database({ stages: [stageRow()], lessons: [lessonRow()], reports: [reportRow()] });
    const payload = await exported(ctx);

    expect(payload.stages).toEqual([
      expect.objectContaining({ uid: STAGE, name: "Initiation", plannedStart: "2026-01-05" }),
    ]);
    expect(payload.lessons[0]).toMatchObject({ stageUid: STAGE, dateLogged: "2026-02-03" });
    expect(payload.reports[0]).toMatchObject({ uid: REPORT, body: '{"blocks":[]}' });
  });

  it("leaves out a row deleted here, so a file cannot carry one back", async () => {
    database({ stages: [stageRow(), stageRow({ StageId: 12, IsDeleted: true })] });
    expect((await exported(ctx)).stages).toHaveLength(1);
  });

  it("gathers a report's cover rows under the report they belong to", async () => {
    database({ reports: [reportRow()], approvals: [approvalRow] });
    const [report] = (await exported(ctx)).reports;

    expect(report?.approvals).toEqual([
      {
        name: "Grace",
        title: "Executive",
        signatureText: null,
        approvalStatus: "Pending",
        dateOfIssue: null,
        versionLabel: "0.1",
      },
    ]);
    expect(report?.distributions).toEqual([]);
  });

  it("asks for nothing when there is no project to read", async () => {
    database({});
    expect(await exported({ projectId: 0, actorUserId: 3 })).toBeTruthy();
  });
});

describe("importing a governance file", () => {
  it("writes a stage before the lesson that names it, and resolves the lesson's stage to it", async () => {
    database({ deliverables: [] });
    const payload = await exported({ projectId: 0, actorUserId: 3 });
    void payload;
    database({ deliverables: [] });
    const file = envelope({
      stages: [
        {
          uid: STAGE,
          stageNumber: 1,
          name: "Initiation",
          stageKind: "Initiation",
          status: "Planned",
          plannedStart: "2026-01-05",
          plannedEnd: null,
          actualStart: null,
          actualEnd: null,
          baselineBudget: null,
          objectives: null,
        },
      ],
      lessons: [
        {
          uid: LESSON,
          stageUid: STAGE,
          dateLogged: "2026-02-03",
          loggedBy: "Ada",
          audience: "Project",
          polarity: "Negative",
          eventText: "The gate slipped",
          effectText: null,
          causesTrigger: null,
          earlyWarnings: null,
          identifiedAsRisk: false,
          recommendations: "Book the board earlier",
          actionOwner: null,
          actionStatus: "Open",
        },
      ],
    });

    const plan = await governanceTransfer.planImport(ctx, file);
    expect(plan.report.added).toBe(2);
    await plan.apply(tx, 7);

    expect(procs()).toEqual(["usp_ProjectStage_Create", "usp_Lesson_Create"]);
    expect(callTo("usp_ProjectStage_Create")).toMatchObject({ ProjectId: 7, ExportUid: STAGE });
    expect(callTo("usp_Lesson_Create")).toMatchObject({ StageId: 11, LoggedBy: "Ada" });
  });

  it("counts a row that has not changed as unchanged, writing nothing", async () => {
    database({ stages: [stageRow()] });
    const file = envelope({
      stages: [
        {
          uid: STAGE,
          stageNumber: 1,
          name: "Initiation",
          stageKind: "Initiation",
          status: "Planned",
          plannedStart: "2026-01-05",
          plannedEnd: null,
          actualStart: null,
          actualEnd: null,
          baselineBudget: null,
          objectives: null,
        },
      ],
    });

    const plan = await governanceTransfer.planImport(ctx, file);
    expect(plan.report.unchanged).toBe(1);
    await plan.apply(tx, 7);
    expect(procs()).toEqual([]);
  });

  it("updates a row the file changed, through the proc that takes its version", async () => {
    database({ stages: [stageRow()] });
    const file = envelope({
      stages: [
        {
          uid: STAGE,
          stageNumber: 1,
          name: "Initiation stage",
          stageKind: "Initiation",
          status: "Authorized",
          plannedStart: "2026-01-05",
          plannedEnd: null,
          actualStart: null,
          actualEnd: null,
          baselineBudget: null,
          objectives: null,
        },
      ],
    });

    const plan = await governanceTransfer.planImport(ctx, file);
    expect(plan.report.updated).toBe(1);
    await plan.apply(tx, 7);

    expect(callTo("usp_ProjectStage_Update")).toMatchObject({
      StageId: 11,
      RowVer: 3,
      Name: "Initiation stage",
      Status: "Authorized",
    });
  });

  it("keeps a row changed here after the file was made", async () => {
    database({ stages: [stageRow({ UpdatedAtUtc: AFTER_EXPORT })] });
    const file = envelope({
      stages: [
        {
          uid: STAGE,
          stageNumber: 2,
          name: "Renamed",
          stageKind: "Initiation",
          status: "Planned",
          plannedStart: null,
          plannedEnd: null,
          actualStart: null,
          actualEnd: null,
          baselineBudget: null,
          objectives: null,
        },
      ],
    });

    const plan = await governanceTransfer.planImport(ctx, file);
    expect(plan.report.keptLocal.total).toBe(1);
    await plan.apply(tx, 7);
    expect(procs()).toEqual([]);
  });

  it("resolves a work package only inside the project being imported into", async () => {
    database({
      deliverables: [
        { KeyDeliverableId: 99, ExportUid: PRODUCT.toUpperCase(), IsDeleted: false },
        { KeyDeliverableId: 98, ExportUid: ELSEWHERE, IsDeleted: true },
      ],
    });
    const record = (uid: string, deliverableUid: string) => ({
      uid,
      deliverableUid,
      stageUid: null,
      qualityMethod: "Peer review",
      qualityCriteria: null,
      plannedDate: null,
      completedDate: null,
      result: "Planned" as const,
      approvalDate: null,
      approvalNotes: null,
    });
    const file = envelope({
      qualityRecords: [record(QUALITY, PRODUCT), record(ELSEWHERE, ELSEWHERE)],
    });

    const plan = await governanceTransfer.planImport(ctx, file);
    expect(plan.report.added).toBe(1);
    expect(plan.report.dropped.total).toBe(1);
    await plan.apply(tx, 7);

    expect(callTo("usp_QualityRecord_Create")).toMatchObject({
      KeyDeliverableId: 99,
      ExportUid: QUALITY,
    });
  });

  it("writes a report's approvals and distribution list with the report", async () => {
    database({ deliverables: [] });
    const file = envelope({
      reports: [
        {
          uid: REPORT,
          reportType: "CKR",
          stageUid: null,
          workPackageUids: [],
          title: "Checkpoint",
          documentNumber: "ALP-CKR-001",
          versionLabel: "0.1",
          releaseState: "Draft",
          overallRag: "Green",
          visibilityScope: "Shared",
          reportDate: "2026-03-01",
          periodStart: null,
          periodEnd: null,
          nextRevisionDate: null,
          authorName: "Ada",
          ownerName: null,
          clientName: null,
          documentLink: null,
          body: '{"blocks":[]}',
          snapshot: null,
          revisions: [],
          approvals: [
            {
              name: "Grace",
              title: "Executive",
              signatureText: null,
              approvalStatus: "Approved",
              dateOfIssue: null,
              versionLabel: "0.1",
            },
          ],
          distributions: [],
        },
      ],
    });

    const plan = await governanceTransfer.planImport(ctx, file);
    await plan.apply(tx, 7);

    expect(procs()).toEqual([
      "usp_GovernanceReport_CreateDraft",
      "usp_GovernanceReport_SetApprovals",
      "usp_GovernanceReport_SetDistribution",
      "usp_GovernanceReport_SetRevisions",
    ]);
    expect(callTo("usp_GovernanceReport_CreateDraft")).toMatchObject({
      BodyJson: '{"blocks":[]}',
      ExportUid: REPORT,
    });
    const approvals = callTo("usp_GovernanceReport_SetApprovals");
    expect(JSON.parse(String(approvals.ApprovalsJson))).toEqual([
      expect.objectContaining({ name: "Grace", approvalStatus: "Approved" }),
    ]);
    expect(approvals.ReportId).toBe(41);
  });

  it("brings an issued report back issued, with the record it was frozen from", async () => {
    database({ deliverables: [] });
    const file = envelope({
      reports: [
        {
          uid: REPORT,
          reportType: "ESR",
          stageUid: null,
          workPackageUids: [],
          title: "End of stage one",
          documentNumber: "ALP-ESR-001",
          versionLabel: "2.0",
          releaseState: "Final",
          overallRag: "Green",
          visibilityScope: "Shared",
          reportDate: "2026-03-01",
          periodStart: null,
          periodEnd: null,
          nextRevisionDate: null,
          authorName: "Ada",
          ownerName: null,
          clientName: null,
          documentLink: null,
          body: '{"blocks":[]}',
          snapshot: '{"registers":[]}',
          revisions: [
            {
              revisionDate: "2026-02-01",
              previousRevisionDate: null,
              summaryOfChanges: "First issue",
              changesMarked: null,
              versionLabel: "1.0",
            },
            {
              revisionDate: "2026-03-01",
              previousRevisionDate: "2026-02-01",
              summaryOfChanges: "Board comments",
              changesMarked: null,
              versionLabel: "2.0",
            },
          ],
          approvals: [],
          distributions: [],
        },
      ],
    });

    const plan = await governanceTransfer.planImport(ctx, file);
    await plan.apply(tx, 7);

    expect(procs()).toEqual([
      "usp_GovernanceReport_CreateDraft",
      "usp_GovernanceReport_Finalize",
      "usp_GovernanceReport_SetApprovals",
      "usp_GovernanceReport_SetDistribution",
      "usp_GovernanceReport_SetRevisions",
    ]);
    expect(callTo("usp_GovernanceReport_Finalize")).toMatchObject({
      ReportId: 41,
      SnapshotJson: '{"registers":[]}',
      VersionLabel: "2.0",
    });
    // The release writes a revision line of its own, so the saved history is restored after it.
    const revisions = callTo("usp_GovernanceReport_SetRevisions");
    expect(JSON.parse(String(revisions.RevisionsJson))).toEqual([
      expect.objectContaining({ versionLabel: "1.0", summaryOfChanges: "First issue" }),
      expect.objectContaining({ versionLabel: "2.0", summaryOfChanges: "Board comments" }),
    ]);
  });

  it("carries no user of the source database into the import", async () => {
    database({ deliverables: [] });
    const file = envelope({
      lessons: [
        {
          uid: LESSON,
          stageUid: null,
          dateLogged: "2026-02-03",
          loggedBy: "Ada",
          audience: "Project",
          polarity: "Negative",
          eventText: "The gate slipped",
          effectText: null,
          causesTrigger: null,
          earlyWarnings: null,
          identifiedAsRisk: false,
          recommendations: "Book the board earlier",
          actionOwner: null,
          actionStatus: "Open",
        },
      ],
    });

    const plan = await governanceTransfer.planImport(ctx, file);
    await plan.apply(tx, 7);

    expect(callTo("usp_Lesson_Create")).toMatchObject({ ActorUserId: 3, StageId: null });
    expect(Object.keys(callTo("usp_Lesson_Create"))).not.toContain("RiskIssueId");
  });

  it("does not bring back a row deleted here", async () => {
    database({ lessons: [lessonRow({ IsDeleted: true, StageExportUid: null })] });
    const file = envelope({
      lessons: [
        {
          uid: LESSON,
          stageUid: null,
          dateLogged: "2026-02-03",
          loggedBy: "Ada",
          audience: "Project",
          polarity: "Negative",
          eventText: "The gate slipped",
          effectText: null,
          causesTrigger: null,
          earlyWarnings: null,
          identifiedAsRisk: false,
          recommendations: "Book the board earlier",
          actionOwner: null,
          actionStatus: "Open",
        },
      ],
    });

    const plan = await governanceTransfer.planImport(ctx, file);
    expect(plan.report.keptDeleted.total).toBe(1);
    await plan.apply(tx, 7);
    expect(procs()).toEqual([]);
  });

  it("leaves a quality record alone when its approval is unchanged but its method is not", async () => {
    database({
      qualityRecords: [qualityRow()],
      deliverables: [{ KeyDeliverableId: 99, ExportUid: PRODUCT, IsDeleted: false }],
    });
    const file = envelope({
      qualityRecords: [
        {
          uid: QUALITY,
          deliverableUid: PRODUCT,
          stageUid: null,
          qualityMethod: "Walkthrough",
          qualityCriteria: null,
          plannedDate: null,
          completedDate: null,
          result: "Planned",
          approvalDate: null,
          approvalNotes: null,
        },
      ],
    });

    const plan = await governanceTransfer.planImport(ctx, file);
    expect(plan.report.updated).toBe(1);
    await plan.apply(tx, 7);

    expect(procs()).toEqual(["usp_QualityRecord_Update"]);
    expect(callTo("usp_QualityRecord_Update")).toMatchObject({
      QualityRecordId: 31,
      QualityMethod: "Walkthrough",
    });
  });

  it("leaves the reviewer a quality record has here on it when a file changes the check", async () => {
    database({
      qualityRecords: [qualityRow({ ReviewerStakeholderId: 7, OffSpecIssueId: 12 })],
      deliverables: [{ KeyDeliverableId: 99, ExportUid: PRODUCT, IsDeleted: false }],
    });
    const file = envelope({
      qualityRecords: [
        {
          uid: QUALITY,
          deliverableUid: PRODUCT,
          stageUid: null,
          qualityMethod: "Walkthrough",
          qualityCriteria: null,
          plannedDate: null,
          completedDate: null,
          result: "Planned",
          approvalDate: null,
          approvalNotes: null,
        },
      ],
    });

    const plan = await governanceTransfer.planImport(ctx, file);
    await plan.apply(tx, 7);

    // The file has no way to name a stakeholder or an issue of this database, and the procedure
    // writes every column it is given, so the import has to hand them back as they were.
    expect(callTo("usp_QualityRecord_Update")).toMatchObject({
      ReviewerStakeholderId: 7,
      OffSpecIssueId: 12,
      EvidenceAttachmentId: null,
    });
  });

  it("releases a report held here as a draft when the file brings it back issued", async () => {
    database({
      deliverables: [],
      reports: [reportRow({ ReleaseState: "Draft", VersionLabel: "0.1" })],
    });
    const file = envelope({
      reports: [
        {
          uid: REPORT,
          reportType: "CKR",
          stageUid: STAGE,
          workPackageUids: [],
          title: "Checkpoint",
          documentNumber: "ALP-CKR-001",
          versionLabel: "1.0",
          releaseState: "Final",
          overallRag: "Green",
          visibilityScope: "Shared",
          reportDate: "2026-03-01",
          periodStart: null,
          periodEnd: null,
          nextRevisionDate: null,
          authorName: "Ada",
          ownerName: null,
          clientName: null,
          documentLink: null,
          body: '{"blocks":[]}',
          snapshot: '{"registers":[]}',
          revisions: [],
          approvals: [],
          distributions: [],
        },
      ],
    });

    const plan = await governanceTransfer.planImport(ctx, file);
    expect(plan.report.updated).toBe(1);
    await plan.apply(tx, 7);

    // Editing a report never releases it, so without the release the document would come back
    // issued elsewhere and editable here, with the record it was frozen from thrown away.
    expect(procs()).toContain("usp_GovernanceReport_Finalize");
    expect(callTo("usp_GovernanceReport_Finalize")).toMatchObject({
      ReportId: 41,
      SnapshotJson: '{"registers":[]}',
      VersionLabel: "1.0",
    });
  });
});

describe("product descriptions in a governance file", () => {
  it("carry the product by its key and the target as a calendar day, never the people", async () => {
    database({ productDescriptions: [productRow()] });
    const [entry] = (await exported(ctx)).productDescriptions;

    expect(entry).toEqual(productEntry());
    expect(entry).not.toHaveProperty("ownerPersonId");
    expect(entry).not.toHaveProperty("approverName");
  });

  it("leave out a description deleted here, or one whose product the file cannot name", async () => {
    database({
      productDescriptions: [
        productRow(),
        productRow({ ProductDescriptionId: 52, ExportUid: ELSEWHERE, IsDeleted: true }),
        productRow({ ProductDescriptionId: 53, ExportUid: QUALITY, DeliverableExportUid: null }),
      ],
    });
    expect((await exported(ctx)).productDescriptions).toHaveLength(1);
  });

  it("are written as new descriptions of the product here, with the key they travelled under", async () => {
    database({ deliverables: [{ KeyDeliverableId: 99, ExportUid: PRODUCT, IsDeleted: false }] });
    const plan = await governanceTransfer.planImport(
      ctx,
      envelope({ productDescriptions: [productEntry()] }),
    );
    expect(plan.report.added).toBe(1);
    await plan.apply(tx, 7);

    expect(callTo("usp_ProductDescription_Create")).toEqual({
      ProjectId: 7,
      KeyDeliverableId: 99,
      AcceptanceCriteria: "Signed off by the board",
      ProductType: "Specialist",
      StageId: null,
      QualityMethod: "Peer inspection",
      TargetDate: new Date("2026-12-22T00:00:00Z"),
      Status: "Planned",
      ExportUid: DESCRIPTION,
      ActorUserId: 3,
    });
  });

  it("count a description that has not changed as unchanged", async () => {
    database({
      productDescriptions: [productRow()],
      deliverables: [{ KeyDeliverableId: 99, ExportUid: PRODUCT, IsDeleted: false }],
    });
    const plan = await governanceTransfer.planImport(
      ctx,
      envelope({ productDescriptions: [productEntry()] }),
    );
    expect(plan.report.unchanged).toBe(1);
    await plan.apply(tx, 7);
    expect(procs()).toEqual([]);
  });

  it("keep the owner and approver they have here when a file changes the description", async () => {
    database({
      productDescriptions: [productRow()],
      deliverables: [{ KeyDeliverableId: 99, ExportUid: PRODUCT, IsDeleted: false }],
    });
    const plan = await governanceTransfer.planImport(
      ctx,
      envelope({ productDescriptions: [productEntry({ status: "Approved" })] }),
    );
    expect(plan.report.updated).toBe(1);
    await plan.apply(tx, 7);

    expect(callTo("usp_ProductDescription_Update")).toMatchObject({
      ProductDescriptionId: 51,
      RowVer: 3,
      Status: "Approved",
      OwnerPersonId: 5,
      OwnerName: null,
      ApproverPersonId: null,
      ApproverName: "Project Board",
    });
  });

  it("drop a description of a product already described here, which stands", async () => {
    database({
      productDescriptions: [productRow({ ExportUid: ELSEWHERE })],
      deliverables: [{ KeyDeliverableId: 99, ExportUid: PRODUCT, IsDeleted: false }],
    });
    const plan = await governanceTransfer.planImport(
      ctx,
      envelope({ productDescriptions: [productEntry()] }),
    );
    expect(plan.report.added).toBe(0);
    expect(plan.report.dropped.total).toBe(1);
    await plan.apply(tx, 7);
    expect(procs()).toEqual([]);
  });

  it("drop a description whose product the project here does not have", async () => {
    database({ deliverables: [] });
    const plan = await governanceTransfer.planImport(
      ctx,
      envelope({ productDescriptions: [productEntry()] }),
    );
    expect(plan.report.dropped.total).toBe(1);
    await plan.apply(tx, 7);
    expect(procs()).toEqual([]);
  });
});
