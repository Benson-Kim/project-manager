import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DbTransaction } from "@/lib/db";
import { ENVELOPE_VERSION, sealEnvelope } from "@/modules/transfer/envelope";
import { wbsPayloadSchema, type WbsEntry } from "../payload";

vi.mock("@/lib/db", () => ({
  execProcSets: vi.fn(),
  execProcTx: vi.fn(),
}));
vi.mock("@/modules/lookup-lists/repository/lookup-lists", () => ({
  getLookupLists: vi.fn(),
}));

import { execProcSets, execProcTx } from "@/lib/db";
import { getLookupLists } from "@/modules/lookup-lists/repository/lookup-lists";
import { wbsTransfer } from "../index";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const EXPORTED_AT = "2026-12-01T10:00:00.000Z";
const BEFORE_EXPORT = new Date("2026-11-30T10:00:00.000Z");
const NEW_IDS: Record<string, number> = { [A]: 30, [B]: 20, [C]: 40 };

const row = (uid: string, over: Record<string, unknown> = {}) => ({
  KeyDeliverableId: 10,
  ExportUid: uid.toUpperCase(),
  ParentExportUid: null,
  SortOrder: "1",
  KeyRequirement: "Task",
  RequestedDate: null,
  StartDate: null,
  Deadline: null,
  ActualDate: null,
  Priority: null,
  Status: null,
  Color: null,
  IsMilestone: false,
  Budget: null,
  Note: null,
  IsDeleted: false,
  UpdatedAtUtc: BEFORE_EXPORT,
  RowVer: "3",
  HasChildren: false,
  AssigneeIds: null,
  ...over,
});

const entry = (uid: string, over: Partial<WbsEntry> = {}): WbsEntry => ({
  uid,
  parentUid: null,
  title: "Task",
  requestedDate: null,
  startDate: null,
  deadline: null,
  actualDate: null,
  priority: null,
  status: null,
  color: null,
  isMilestone: false,
  budget: null,
  note: null,
  ...over,
});

const link = (predecessorUid: string, successorUid: string) => ({
  predecessorUid,
  successorUid,
  type: "FS" as const,
  lagDays: 2,
});

const envelope = (items: unknown[], dependencies: unknown[] = []) =>
  sealEnvelope({
    modulus: ENVELOPE_VERSION,
    module: "wbs",
    schemaVersion: 1,
    app: { name: "Modulus", version: "1.0.0" },
    exportedAtUtc: EXPORTED_AT,
    source: { projectName: "Alpha" },
    payload: { items, dependencies } as unknown as Parameters<typeof sealEnvelope>[0]["payload"],
  });

function database(rows: Array<ReturnType<typeof row>>, dependencies: unknown[] = []) {
  const versions = new Map<number, number>(rows.map((r) => [r.KeyDeliverableId, Number(r.RowVer)]));
  vi.mocked(execProcSets).mockImplementation(async () => [rows, dependencies]);
  vi.mocked(execProcTx).mockImplementation(async (_tx, proc, params = {}) => {
    if (proc === "usp_KeyDeliverable_Create") {
      const id = NEW_IDS[String(params.ExportUid)] ?? 99;
      const parent = params.ParentKeyDeliverableId;
      if (typeof parent === "number") versions.set(parent, (versions.get(parent) ?? 0) + 1);
      versions.set(id, 1);
      return [{ KeyDeliverableId: id, RowVer: "1" }];
    }
    const id = Number(params.KeyDeliverableId);
    if (proc === "usp_KeyDeliverable_GetById") return [{ RowVer: String(versions.get(id)) }];
    if (proc === "usp_KeyDeliverableDependency_Link") return [];
    if (versions.get(id) !== params.RowVer) throw new Error("stale row version");
    const next = Number(params.RowVer) + 1;
    versions.set(id, next);
    if (proc === "usp_KeyDeliverable_SetNote" || proc === "usp_KeyDeliverable_Update") {
      return [{ KeyDeliverableId: id, ProjectId: 5, RowVer: String(next) }];
    }
    return [{ ProjectId: 5 }];
  });
}

const tx = {} as DbTransaction;
const ctx = { projectId: 5, actorUserId: 9 };
const procs = () => vi.mocked(execProcTx).mock.calls.map(([, proc]) => proc);
const paramsOf = (proc: string) =>
  vi
    .mocked(execProcTx)
    .mock.calls.filter(([, name]) => name === proc)
    .map(([, , params]) => params);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getLookupLists).mockResolvedValue({
    "key-deliverable.priority": { options: [{ label: "High" }, { label: "Low" }] },
    "key-deliverable.status": { options: [{ label: "Open" }, { label: "Done" }] },
  } as never);
});

describe("wbs transfer: export", () => {
  it("carries live rows only, in tree order, by lower-case key, with their links", async () => {
    database(
      [
        row(A, { SortOrder: "2" }),
        row(B, { KeyDeliverableId: 11, SortOrder: "3", IsDeleted: true }),
        row(C, {
          KeyDeliverableId: 12,
          SortOrder: "1",
          ParentExportUid: A.toUpperCase(),
          Budget: "2.5",
          StartDate: "2026-12-02",
          Deadline: "2026-12-04",
        }),
      ],
      [
        {
          PredecessorExportUid: C.toUpperCase(),
          SuccessorExportUid: A.toUpperCase(),
          DependencyType: "FS",
          LagDays: "2",
        },
      ],
    );
    const payload = await wbsTransfer.buildPayload(ctx);
    expect(payload).toEqual({
      items: [
        entry(C, { parentUid: A, budget: 2.5, startDate: "2026-12-02", deadline: "2026-12-04" }),
        entry(A),
      ],
      dependencies: [link(C, A)],
    });
    expect(wbsPayloadSchema.safeParse(payload).success).toBe(true);
    expect(vi.mocked(execProcSets)).toHaveBeenCalledWith("usp_KeyDeliverable_ListForTransfer", {
      ProjectId: 5,
      ActorUserId: 9,
    });
  });

  it("never puts a row number or an assignee in the file", async () => {
    database([row(A, { KeyDeliverableId: 4141, AssigneeIds: "[7777]" })]);
    const payload = await wbsTransfer.buildPayload(ctx);
    const [first] = (payload as { items: WbsEntry[] }).items;
    expect(Object.keys(first ?? {}).sort()).toEqual(Object.keys(entry(A)).sort());
    expect(JSON.stringify(payload)).not.toMatch(/4141|7777/);
  });
});

describe("wbs transfer: import", () => {
  it("writes new rows and their notes, then changes, then links", async () => {
    database([row(A)]);
    const plan = await wbsTransfer.planImport(
      ctx,
      envelope(
        [entry(A, { title: "Renamed" }), entry(B, { title: "New item", note: "hello" })],
        [link(A, B)],
      ),
    );
    expect(plan.report).toMatchObject({ added: 1, updated: 1 });
    expect(vi.mocked(execProcTx)).not.toHaveBeenCalled();

    await plan.apply(tx, 5);

    expect(procs()).toEqual([
      "usp_KeyDeliverable_Create",
      "usp_KeyDeliverable_SetNote",
      "usp_KeyDeliverable_GetById",
      "usp_KeyDeliverable_Rename",
      "usp_KeyDeliverableDependency_Link",
    ]);
    expect(paramsOf("usp_KeyDeliverable_Create")[0]).toMatchObject({
      ProjectId: 5,
      KeyRequirement: "New item",
      ExportUid: B,
      ParentKeyDeliverableId: null,
      AssigneeIds: null,
      AfterKeyDeliverableId: null,
      ActorUserId: 9,
    });
    expect(paramsOf("usp_KeyDeliverable_SetNote")[0]).toMatchObject({
      KeyDeliverableId: 20,
      Note: "hello",
      RowVer: 1,
    });
    expect(paramsOf("usp_KeyDeliverable_Rename")[0]).toMatchObject({
      KeyDeliverableId: 10,
      KeyRequirement: "Renamed",
      RowVer: 3,
      ActorUserId: 9,
    });
    expect(paramsOf("usp_KeyDeliverableDependency_Link")[0]).toMatchObject({
      PredecessorId: 10,
      SuccessorId: 20,
      DependencyType: "FS",
      LagDays: 2,
      ActorUserId: 9,
    });
  });

  it("carries the row version through a run of steps on one row, re-reading it when a step does not return it", async () => {
    database([row(A, { StartDate: "2026-12-02", Deadline: "2026-12-03" })]);
    const plan = await wbsTransfer.planImport(
      ctx,
      envelope([
        entry(A, {
          title: "Renamed",
          startDate: "2026-12-02",
          deadline: "2026-12-05",
          note: "hello",
        }),
      ]),
    );

    await plan.apply(tx, 5);

    expect(procs()).toEqual([
      "usp_KeyDeliverable_GetById",
      "usp_KeyDeliverable_Reschedule",
      "usp_KeyDeliverable_GetById",
      "usp_KeyDeliverable_Rename",
      "usp_KeyDeliverable_GetById",
      "usp_KeyDeliverable_SetNote",
    ]);
    expect(paramsOf("usp_KeyDeliverable_Reschedule")[0]).toMatchObject({
      StartDate: "2026-12-02",
      Deadline: "2026-12-05",
      RowVer: 3,
    });
    expect(paramsOf("usp_KeyDeliverable_Rename")[0]).toMatchObject({ RowVer: 4 });
    expect(paramsOf("usp_KeyDeliverable_SetNote")[0]).toMatchObject({ Note: "hello", RowVer: 5 });
  });

  it("uses the full update for a priority or budget change and keeps the assignees as they are here", async () => {
    database([row(A, { AssigneeIds: "[1,2]" })]);
    const plan = await wbsTransfer.planImport(
      ctx,
      envelope([entry(A, { priority: "High", budget: 12 })]),
    );

    await plan.apply(tx, 5);

    expect(procs()).toEqual(["usp_KeyDeliverable_GetById", "usp_KeyDeliverable_Update"]);
    expect(paramsOf("usp_KeyDeliverable_Update")[0]).toMatchObject({
      KeyDeliverableId: 10,
      ProjectId: 5,
      KeyRequirement: "Task",
      StartDate: null,
      Priority: "High",
      Budget: 12,
      BudgetSet: true,
      ColorSet: false,
      AssigneeIds: "[1,2]",
      RowVer: 3,
      ActorUserId: 9,
    });
  });

  it("writes a change to a row after a new child under it has moved its version", async () => {
    database([row(A)]);
    const plan = await wbsTransfer.planImport(
      ctx,
      envelope([entry(A, { title: "Renamed" }), entry(B, { parentUid: A })]),
    );

    await plan.apply(tx, 5);

    expect(procs()).toEqual([
      "usp_KeyDeliverable_Create",
      "usp_KeyDeliverable_GetById",
      "usp_KeyDeliverable_Rename",
    ]);
    expect(paramsOf("usp_KeyDeliverable_Create")[0]).toMatchObject({ ParentKeyDeliverableId: 10 });
    expect(paramsOf("usp_KeyDeliverable_Rename")[0]).toMatchObject({
      KeyDeliverableId: 10,
      RowVer: 4,
    });
  });

  it("leaves a row changed here alone and writes nothing for it", async () => {
    database([row(A, { UpdatedAtUtc: new Date("2026-12-02T10:00:00.000Z") })]);
    const plan = await wbsTransfer.planImport(
      ctx,
      envelope([entry(A, { title: "Older wording" })]),
    );
    await plan.apply(tx, 5);
    expect(plan.report.keptLocal.total).toBe(1);
    expect(procs()).toEqual([]);
  });

  it("makes a new project's rows without reading any, parents first, and links them by the new ids", async () => {
    database([]);
    const plan = await wbsTransfer.planImport(
      { projectId: null, actorUserId: 9 },
      envelope([entry(B, { parentUid: A }), entry(A), entry(C)], [link(A, C)]),
    );
    expect(vi.mocked(execProcSets)).not.toHaveBeenCalled();

    await plan.apply(tx, 99);

    expect(procs()).toEqual([
      "usp_KeyDeliverable_Create",
      "usp_KeyDeliverable_Create",
      "usp_KeyDeliverable_Create",
      "usp_KeyDeliverableDependency_Link",
    ]);
    const made = paramsOf("usp_KeyDeliverable_Create");
    const create = (uid: string) => made.find((params) => params?.ExportUid === uid);
    expect(create(A)).toMatchObject({ ProjectId: 99, ParentKeyDeliverableId: null });
    expect(create(B)).toMatchObject({ ProjectId: 99, ParentKeyDeliverableId: 30 });
    expect(paramsOf("usp_KeyDeliverableDependency_Link")[0]).toMatchObject({
      PredecessorId: 30,
      SuccessorId: 40,
    });
  });

  it("refuses a payload that does not fit the schema before reading the project", async () => {
    database([]);
    await expect(wbsTransfer.planImport(ctx, envelope([entry("not-a-key")]))).rejects.toMatchObject(
      {
        reason: "invalidPayload",
      },
    );
    expect(vi.mocked(execProcSets)).not.toHaveBeenCalled();
  });

  it("stops and lets the transaction roll back when a write is refused", async () => {
    database([row(A)]);
    const plan = await wbsTransfer.planImport(ctx, envelope([entry(A, { title: "Renamed" })]));
    vi.mocked(execProcTx).mockRejectedValueOnce(new Error("refused"));
    await expect(plan.apply(tx, 5)).rejects.toThrow("refused");
  });
});
