import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DbTransaction } from "@/lib/db";
import { ENVELOPE_VERSION, sealEnvelope } from "@/modules/transfer/envelope";
import type { RequirementsPayload } from "../payload";

vi.mock("@/lib/db", () => ({
  execProcSets: vi.fn(),
  execProcTx: vi.fn(),
}));

import { execProcSets, execProcTx } from "@/lib/db";
import { requirementsTransfer } from "../index";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const P = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const EXPORTED_AT = "2026-12-01T10:00:00.000Z";
const BEFORE_EXPORT = new Date("2026-11-30T10:00:00.000Z");

const row = (uid: string, over: Record<string, unknown> = {}) => ({
  RequirementId: 10,
  ExportUid: uid.toUpperCase(),
  ParentExportUid: null,
  RequirementType: "BR",
  Requirement: "text",
  IsMet: false,
  MoSCoW: null,
  AcceptanceCriteria: null,
  EstimateDays: null,
  IsDeleted: false,
  UpdatedAtUtc: BEFORE_EXPORT,
  RowVer: "3",
  ...over,
});

const entry = (uid: string, over: Record<string, unknown> = {}) => ({
  uid,
  type: "BR",
  parentUid: null,
  requirement: "text",
  isMet: false,
  moscow: null,
  acceptanceCriteria: null,
  estimateDays: null,
  validatesUids: [],
  ...over,
});

const envelope = (requirements: unknown[]) =>
  sealEnvelope({
    modulus: ENVELOPE_VERSION,
    module: "requirements",
    schemaVersion: 1,
    app: { name: "Modulus", version: "1.0.0" },
    exportedAtUtc: EXPORTED_AT,
    source: { projectName: "Alpha" },
    payload: { requirements } as unknown as RequirementsPayload,
  });

const RULES = [{ DownstreamType: "FR", UpstreamType: "BR" }];

function database(rows: unknown[], links: unknown[] = []) {
  vi.mocked(execProcSets).mockImplementation(async (proc) => {
    if (proc === "usp_RequirementLinkRule_List") return [RULES];
    return [rows, links];
  });
  vi.mocked(execProcTx).mockImplementation(async (_tx, proc, params = {}) => {
    if (proc === "usp_Requirement_Create") {
      return [
        {
          RequirementId: params.ExportUid === B ? 20 : params.ExportUid === P ? 30 : 40,
          RowVer: "1",
          RequirementType: params.RequirementType ?? "FR",
          Requirement: params.Requirement,
          IsMet: params.IsMet,
        },
      ];
    }
    return [{ RowVer: String(Number(params.RowVer) + 1) }];
  });
}

const tx = {} as DbTransaction;
const procs = () => vi.mocked(execProcTx).mock.calls.map(([, proc]) => proc);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("requirements transfer: export", () => {
  it("carries live rows only, by lower-case key, with their links grouped", async () => {
    database(
      [
        row(A),
        row(B, { RequirementId: 11, IsDeleted: true }),
        row(C, { RequirementId: 12, RequirementType: "FR", EstimateDays: "2.5" }),
      ],
      [{ ExportUid: C.toUpperCase(), ValidatesExportUid: A.toUpperCase() }],
    );
    const payload = await requirementsTransfer.buildPayload({ projectId: 5, actorUserId: 9 });
    expect(payload).toEqual({
      requirements: [entry(A), entry(C, { type: "FR", estimateDays: 2.5, validatesUids: [A] })],
    });
    expect(vi.mocked(execProcSets)).toHaveBeenCalledWith("usp_Requirement_ListForTransfer", {
      ProjectId: 5,
      ActorUserId: 9,
    });
  });

  it("never puts a row number or owner in the file", async () => {
    database([row(A, { Number: 4, OwnerStakeholderId: 77 })]);
    const payload = (await requirementsTransfer.buildPayload({ projectId: 5, actorUserId: 9 })) as {
      requirements: Array<Record<string, unknown>>;
    };
    expect(Object.keys(payload.requirements[0] ?? {})).not.toContain("RequirementId");
    expect(JSON.stringify(payload)).not.toContain("77");
  });
});

describe("requirements transfer: import", () => {
  it("writes new rows, then changes, then links, chaining the row version", async () => {
    database([row(A)]);
    const plan = await requirementsTransfer.planImport(
      { projectId: 5, actorUserId: 9 },
      envelope([
        entry(A, { requirement: "new wording", moscow: "M" }),
        entry(B, { type: "FR", validatesUids: [A] }),
      ]),
    );
    expect(plan.report).toMatchObject({ added: 1, updated: 1 });
    expect(vi.mocked(execProcTx)).not.toHaveBeenCalled();

    await plan.apply(tx, 5);

    expect(procs()).toEqual([
      "usp_Requirement_Create",
      "usp_Requirement_Update",
      "usp_Requirement_SetMoSCoW",
      "usp_Requirement_Update",
    ]);
    const [create, update, moscow, link] = vi
      .mocked(execProcTx)
      .mock.calls.map(([, , params]) => params);
    expect(create).toMatchObject({
      ProjectId: 5,
      RequirementType: "FR",
      ExportUid: B,
      ParentRequirementId: null,
      ValidatesIds: null,
      OwnerStakeholderId: null,
      ActorUserId: 9,
    });
    expect(update).toMatchObject({
      RequirementId: 10,
      Requirement: "new wording",
      ValidatesSet: 0,
      RowVer: 3,
    });
    expect(moscow).toMatchObject({ RequirementId: 10, MoSCoW: "M", RowVer: 4 });
    expect(link).toMatchObject({
      RequirementId: 20,
      ValidatesSet: 1,
      ValidatesIds: "[10]",
      RowVer: 1,
    });
  });

  it("leaves a row changed here alone and writes nothing for it", async () => {
    database([row(A, { UpdatedAtUtc: new Date("2026-12-02T10:00:00.000Z") })]);
    const plan = await requirementsTransfer.planImport(
      { projectId: 5, actorUserId: 9 },
      envelope([entry(A, { requirement: "older wording" })]),
    );
    await plan.apply(tx, 5);
    expect(plan.report.keptLocal.total).toBe(1);
    expect(procs()).toEqual([]);
  });

  it("makes a new project's rows without reading any, and links a child under the type it was given", async () => {
    database([]);
    const plan = await requirementsTransfer.planImport(
      { projectId: null, actorUserId: 9 },
      envelope([
        entry(B),
        entry(P, { type: "FR" }),
        entry(C, { type: "FR", parentUid: P, validatesUids: [B] }),
      ]),
    );
    expect(vi.mocked(execProcSets)).not.toHaveBeenCalledWith(
      "usp_Requirement_ListForTransfer",
      expect.anything(),
    );

    await plan.apply(tx, 99);

    expect(procs()).toEqual([
      "usp_Requirement_Create",
      "usp_Requirement_Create",
      "usp_Requirement_Create",
      "usp_Requirement_Update",
    ]);
    const calls = vi.mocked(execProcTx).mock.calls.map(([, , params]) => params ?? {});
    expect(calls.every((params) => params.ProjectId === undefined || params.ProjectId === 99)).toBe(
      true,
    );
    expect(calls[2]).toMatchObject({
      RequirementType: null,
      ParentRequirementId: 30,
      ExportUid: C,
    });
    expect(calls[3]).toMatchObject({
      RequirementId: 40,
      RequirementType: "FR",
      ValidatesIds: "[20]",
    });
  });

  it("refuses a payload that does not fit the schema before reading the project", async () => {
    database([]);
    await expect(
      requirementsTransfer.planImport(
        { projectId: 5, actorUserId: 9 },
        envelope([entry("not-a-key")]),
      ),
    ).rejects.toMatchObject({ reason: "invalidPayload" });
    expect(vi.mocked(execProcSets)).not.toHaveBeenCalled();
  });
});
