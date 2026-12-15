import { describe, expect, it } from "vitest";
import { migratePayload } from "@/modules/transfer/migrate";
import {
  GOVERNANCE_PAYLOAD_MIGRATIONS,
  GOVERNANCE_SCHEMA_VERSION,
  governancePayloadSchema,
  type GovernancePayload,
} from "../payload";
import { planGovernance, type GovernanceLocal, type LocalGovernanceRow } from "../planner";

const STAGE = "11111111-1111-4111-8111-111111111111";
const OTHER_STAGE = "22222222-2222-4222-8222-222222222222";
const ROW = "33333333-3333-4333-8333-333333333333";
const DELIVERABLE = "44444444-4444-4444-8444-444444444444";
const ELSEWHERE = "55555555-5555-4555-8555-555555555555";

const EXPORTED_AT = Date.parse("2026-12-01T00:00:00.000Z");

function payload(over: Partial<GovernancePayload> = {}): GovernancePayload {
  return {
    stages: [],
    tolerances: [],
    qualityRecords: [],
    productDescriptions: [],
    benefits: [],
    followOnActions: [],
    lessons: [],
    reports: [],
    ...over,
  };
}

function stage(uid = STAGE) {
  return {
    uid,
    stageNumber: 1,
    name: "Initiation",
    stageKind: "Initiation" as const,
    status: "Planned" as const,
    plannedStart: null,
    plannedEnd: null,
    actualStart: null,
    actualEnd: null,
    baselineBudget: null,
    objectives: null,
  };
}

function lesson(stageUid: string | null) {
  return {
    uid: ROW,
    stageUid,
    dateLogged: "2026-11-02",
    loggedBy: "A reviewer",
    audience: "Project" as const,
    polarity: "Negative" as const,
    eventText: "The gate ran late",
    effectText: null,
    causesTrigger: null,
    earlyWarnings: null,
    identifiedAsRisk: false,
    recommendations: "Book the board earlier",
    actionOwner: null,
    actionStatus: "Open" as const,
  };
}

function qualityRecord(deliverableUid: string) {
  return {
    uid: ROW,
    deliverableUid,
    stageUid: null,
    qualityMethod: "Peer review",
    qualityCriteria: null,
    plannedDate: null,
    completedDate: null,
    result: "Planned" as const,
    approvalDate: null,
    approvalNotes: null,
  };
}

function tolerance(stageUid: string | null, deliverableUid: string | null) {
  return {
    uid: ROW,
    stageUid,
    deliverableUid,
    timePlusDays: 5,
    timeMinusDays: null,
    costPlusPct: null,
    costMinusPct: null,
    costPlusAmount: null,
    costMinusAmount: null,
    scopeTolerance: null,
    qualityTolerance: null,
    riskTolerance: null,
    benefitTolerance: null,
    manualStatus: null,
    statusNotes: "Five days either way",
  };
}

function report() {
  return {
    uid: ROW,
    reportType: "HGR" as const,
    stageUid: STAGE,
    workPackageUids: [],
    title: "Highlight report",
    documentNumber: "HGR-001",
    versionLabel: "0.1",
    releaseState: "Draft" as const,
    overallRag: "Green" as const,
    visibilityScope: "Shared" as const,
    reportDate: "2026-11-30",
    periodStart: null,
    periodEnd: null,
    nextRevisionDate: null,
    authorName: "A manager",
    ownerName: null,
    clientName: null,
    documentLink: null,
    body: '{"reportType":"HGR"}',
    snapshot: null,
    revisions: [
      {
        revisionDate: "2026-11-30",
        previousRevisionDate: null,
        summaryOfChanges: "First issue",
        changesMarked: null,
        versionLabel: "0.1",
      },
    ],
    approvals: [
      {
        name: "A board member",
        title: "Executive",
        signatureText: null,
        approvalStatus: "Pending" as const,
        dateOfIssue: null,
        versionLabel: null,
      },
    ],
    distributions: [{ name: "A stakeholder", title: null, dateOfIssue: null, versionLabel: null }],
  };
}

function local(over: Partial<GovernanceLocal> = {}): GovernanceLocal {
  return {
    stages: [],
    tolerances: [],
    qualityRecords: [],
    productDescriptions: [],
    benefits: [],
    followOnActions: [],
    lessons: [],
    reports: [],
    deliverableIdsByUid: {},
    ...over,
  };
}

function here(
  uid: string,
  values: Record<string, unknown>,
  over: Partial<LocalGovernanceRow> = {},
) {
  return {
    id: 7,
    uid,
    isDeleted: false,
    updatedAtMs: Date.parse("2026-10-01T00:00:00.000Z"),
    rowVer: 3,
    values,
    ...over,
  };
}
/** A stage as it sits here once imported: everything the file carries but the key itself. */
function valuesOf(entry: Record<string, unknown>) {
  const copy = { ...entry };
  delete copy.uid;
  return copy;
}

const plan = (p: GovernancePayload, l: GovernanceLocal = local()) =>
  planGovernance({ local: l, payload: p, exportedAtMs: EXPORTED_AT });

describe("the governance payload", () => {
  it("keeps every register and refuses a member it does not know", () => {
    const parsed = governancePayloadSchema.safeParse(payload({ stages: [stage()] }));
    expect(parsed.success).toBe(true);
    expect(governancePayloadSchema.safeParse({ ...payload(), extras: [] }).success).toBe(false);
  });

  it("brings a version 1 file's one work package forward as a list of one", () => {
    const { workPackageUids: _, ...rest } = report();
    void _;
    const old = payload({ reports: [] });
    const v1 = {
      ...old,
      reports: [
        { ...rest, deliverableUid: STAGE },
        { ...rest, uid: STAGE, deliverableUid: null },
      ],
    };
    const parsed = governancePayloadSchema.parse(GOVERNANCE_PAYLOAD_MIGRATIONS[1]!(v1));
    expect(parsed.reports.map((r) => r.workPackageUids)).toEqual([[STAGE], []]);
  });

  it("carries a report's cover tables inside the report", () => {
    const parsed = governancePayloadSchema.safeParse(payload({ reports: [report()] }));
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.reports[0]?.approvals).toHaveLength(1);
  });

  it("brings a file saved before reports had an overall status and audience forward as Green and Shared", () => {
    const older: Record<string, unknown> = report();
    delete older.overallRag;
    delete older.visibilityScope;
    const migrated = migratePayload(
      { ...payload(), reports: [older] },
      1,
      GOVERNANCE_SCHEMA_VERSION,
      GOVERNANCE_PAYLOAD_MIGRATIONS,
    );
    const parsed = governancePayloadSchema.parse(migrated);
    expect(parsed.reports[0]).toMatchObject({ overallRag: "Green", visibilityScope: "Shared" });
  });

  it("keeps a status pack's own overall status and audience", () => {
    const pack = {
      ...report(),
      reportType: "PSR" as const,
      overallRag: "Red" as const,
      visibilityScope: "Internal" as const,
    };
    const parsed = governancePayloadSchema.parse(payload({ reports: [pack] }));
    expect(parsed.reports[0]).toMatchObject({
      reportType: "PSR",
      overallRag: "Red",
      visibilityScope: "Internal",
    });
    expect(
      governancePayloadSchema.safeParse({
        ...payload(),
        reports: [{ ...pack, overallRag: "Blue" }],
      }).success,
    ).toBe(false);
  });
});

describe("product descriptions in the governance payload", () => {
  const description = (over: Record<string, unknown> = {}) => ({
    uid: ROW,
    deliverableUid: DELIVERABLE,
    stageUid: null,
    productType: "Specialist" as const,
    qualityMethod: null,
    targetDate: "2026-12-22",
    status: "Planned" as const,
    acceptanceCriteria: "Signed off by the board",
    ...over,
  });

  it("brings a version 3 file forward with no descriptions", () => {
    const { productDescriptions: _, ...older } = payload();
    void _;
    const migrated = migratePayload(
      older,
      3,
      GOVERNANCE_SCHEMA_VERSION,
      GOVERNANCE_PAYLOAD_MIGRATIONS,
    );
    expect(governancePayloadSchema.parse(migrated).productDescriptions).toEqual([]);
  });

  it("refuses a description with no acceptance criteria, an unknown status or a day that is not one", () => {
    const parse = (over: Record<string, unknown>) =>
      governancePayloadSchema.safeParse(
        payload({ productDescriptions: [description(over) as never] }),
      ).success;
    expect(parse({})).toBe(true);
    expect(parse({ acceptanceCriteria: " " })).toBe(false);
    expect(parse({ status: "Baselined" })).toBe(false);
    expect(parse({ targetDate: "2026-02-30" })).toBe(false);
    expect(parse({ ownerPersonId: 5 })).toBe(false);
  });

  it("keeps one description of a product when the file names it twice", () => {
    const result = planGovernance({
      local: local({ deliverableIdsByUid: { [DELIVERABLE]: 9 } }),
      payload: payload({
        productDescriptions: [description(), description({ uid: OTHER_STAGE })],
      }),
      exportedAtMs: EXPORTED_AT,
    });
    expect(result.ops.map((op) => op.uid)).toEqual([ROW]);
    expect(result.report.dropped.total).toBe(1);
  });

  it("updates the description here when the file's description of the product is the same one", () => {
    const here: LocalGovernanceRow = {
      id: 4,
      uid: ROW,
      isDeleted: false,
      updatedAtMs: EXPORTED_AT - 1,
      rowVer: 2,
      values: { ...description({ status: "Planned" }), deliverableId: 9 },
      keep: { OwnerPersonId: 5 },
    };
    const result = planGovernance({
      local: local({ productDescriptions: [here], deliverableIdsByUid: { [DELIVERABLE]: 9 } }),
      payload: payload({ productDescriptions: [description({ status: "Approved" })] }),
      exportedAtMs: EXPORTED_AT,
    });
    expect(result.ops).toEqual([
      expect.objectContaining({ table: "productDescriptions", id: 4, keep: { OwnerPersonId: 5 } }),
    ]);
  });
});

describe("planning a governance import", () => {
  it("writes the parents before the rows that hang from them", () => {
    const result = plan(
      payload({ stages: [stage()], lessons: [lesson(STAGE)], reports: [report()] }),
    );
    expect(result.ops.map((op) => op.table)).toEqual(["stages", "lessons", "reports"]);
    expect(result.report.added).toBe(3);
  });

  it("keeps a stage reference the file carries and nulls one it does not", () => {
    const kept = plan(payload({ stages: [stage()], lessons: [lesson(STAGE)] }));
    expect(kept.ops[1]?.values.stageUid).toBe(STAGE);

    const lost = plan(payload({ stages: [stage()], lessons: [lesson(OTHER_STAGE)] }));
    expect(lost.ops[1]?.values.stageUid).toBeNull();
    expect(lost.report.dropped.total).toBe(1);
  });

  it("resolves a deliverable only inside the project being imported into", () => {
    const mine = local({ deliverableIdsByUid: { [DELIVERABLE]: 42 } });
    const resolved = plan(payload({ qualityRecords: [qualityRecord(DELIVERABLE)] }), mine);
    expect(resolved.ops[0]?.values.deliverableId).toBe(42);

    const elsewhere = plan(payload({ qualityRecords: [qualityRecord(ELSEWHERE)] }), mine);
    expect(elsewhere.ops).toHaveLength(0);
    expect(elsewhere.report.dropped.total).toBe(1);
  });

  it("drops a tolerance whose owner the project does not have", () => {
    // Two null owners mean the project itself, so a lost owner would widen a work package's
    // tolerance to the whole project. The row is left out and named in the report instead.
    const result = plan(payload({ tolerances: [tolerance(null, ELSEWHERE)] }));
    expect(result.ops).toHaveLength(0);
    expect(result.report.dropped.total).toBe(1);
  });

  it("keeps a tolerance the file set on the project itself", () => {
    const result = plan(payload({ tolerances: [tolerance(null, null)] }));
    expect(result.ops).toHaveLength(1);
    expect(result.report.dropped.total).toBe(0);
  });

  it("leaves a report already issued here alone", () => {
    const file = payload({ stages: [stage()], reports: [report()] });
    const mine = local({
      stages: [here(STAGE, valuesOf(stage()))],
      reports: [here(ROW, { ...valuesOf(report()), title: "As issued", releaseState: "Final" })],
    });
    const result = plan(file, mine);
    expect(result.ops.filter((op) => op.table === "reports")).toHaveLength(0);
    expect(result.report.keptLocal.total).toBe(1);
  });

  it("drops no row when a report loses an optional reference, it only nulls it", () => {
    const result = plan(payload({ reports: [{ ...report(), stageUid: OTHER_STAGE }] }));
    expect(result.ops).toHaveLength(1);
    expect(result.ops[0]?.values.stageUid).toBeNull();
    expect(result.report.dropped.total).toBe(1);
  });

  it("carries no user of the source database into the import", () => {
    const result = plan(payload({ reports: [report()] }));
    const values = result.ops[0]?.values ?? {};
    expect(Object.keys(values).some((member) => member.toLowerCase().includes("userid"))).toBe(
      false,
    );
    expect(values.authorName).toBe("A manager");
  });

  it("updates a row the file changed and leaves an unchanged one alone", () => {
    const entry = stage();
    const values = valuesOf(entry);
    const unchanged = plan(payload({ stages: [entry] }), local({ stages: [here(STAGE, values)] }));
    expect(unchanged.report.unchanged).toBe(1);
    expect(unchanged.ops).toHaveLength(0);

    const changed = plan(
      payload({ stages: [{ ...entry, name: "Delivery" }] }),
      local({ stages: [here(STAGE, values)] }),
    );
    expect(changed.report.updated).toBe(1);
    expect(changed.ops[0]?.id).toBe(7);
    expect(changed.ops[0]?.rowVer).toBe(3);
  });

  it("keeps a row changed here after the file was made, and one deleted here", () => {
    const entry = stage();
    const values = valuesOf(entry);
    const edited = plan(
      payload({ stages: [{ ...entry, name: "Delivery" }] }),
      local({ stages: [here(STAGE, values, { updatedAtMs: EXPORTED_AT + 1000 })] }),
    );
    expect(edited.report.keptLocal.total).toBe(1);
    expect(edited.ops).toHaveLength(0);

    const removed = plan(
      payload({ stages: [entry] }),
      local({ stages: [here(STAGE, values, { isDeleted: true })] }),
    );
    expect(removed.report.keptDeleted.total).toBe(1);
    expect(removed.ops).toHaveLength(0);
  });

  it("names every row already here so an apply can find it by its key", () => {
    const entry = stage();
    const values = valuesOf(entry);
    const result = plan(payload(), local({ stages: [here(STAGE, values)] }));
    expect(result.localIds).toEqual([["stages:" + STAGE, { id: 7, rowVer: 3 }]]);
  });
});
