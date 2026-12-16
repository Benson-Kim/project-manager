import { z } from "zod";
import { execProcSets, execProcTx, type DbTransaction, type ProcParams } from "@/lib/db";
import { getLookupLists } from "@/modules/lookup-lists/repository/lookup-lists";
import { rowVerSchema } from "@/modules/projects/schemas/project";
import { defineTransfer } from "@/modules/transfer/registry";
import { DEPENDENCY_TYPES } from "../schemas/wbs-dependencies";
import { WBS_SCHEMA_VERSION, wbsPayloadSchema, type WbsEntry } from "./payload";
import { planWbs, type LocalWbs, type UpdateOp, type WbsPlan } from "./planner";

const day = z.string().nullable();
const rowSchema = z.object({
  KeyDeliverableId: z.number().int(),
  ExportUid: z.string(),
  ParentExportUid: z.string().nullable(),
  SortOrder: z.coerce.number(),
  KeyRequirement: z.string(),
  RequestedDate: day,
  StartDate: day,
  Deadline: day,
  ActualDate: day,
  Priority: z.string().nullable(),
  Status: z.string().nullable(),
  Color: z.string().nullable(),
  IsMilestone: z.boolean(),
  Budget: z.coerce.number().nullable(),
  Note: z.string().nullable(),
  IsDeleted: z.boolean(),
  UpdatedAtUtc: z.date(),
  RowVer: rowVerSchema,
  HasChildren: z.boolean(),
  AssigneeIds: z.string().nullable(),
});
const dependencySchema = z.object({
  PredecessorExportUid: z.string(),
  SuccessorExportUid: z.string(),
  DependencyType: z.enum(DEPENDENCY_TYPES),
  LagDays: z.coerce.number().int(),
});
const madeSchema = z.object({ KeyDeliverableId: z.number().int(), RowVer: rowVerSchema });
const versionSchema = z.object({ RowVer: rowVerSchema });
const liveSummarySchema = z.object({
  RowVer: rowVerSchema,
  Deadline: z.union([z.date(), z.string()]).nullable().optional(),
  Budget: z.coerce.number().nullable().optional(),
});

const PRIORITY_LIST = "key-deliverable.priority";
const STATUS_LIST = "key-deliverable.status";

const lower = (uid: string) => uid.toLowerCase();

async function loadRows(projectId: number | null, actorUserId: number) {
  if (projectId === null) return { rows: [], dependencies: [] };
  const [rows = [], dependencies = []] = await execProcSets("usp_KeyDeliverable_ListForTransfer", {
    ProjectId: projectId,
    ActorUserId: actorUserId,
  });
  return {
    rows: z.array(rowSchema).parse(rows),
    dependencies: z.array(dependencySchema).parse(dependencies),
  };
}

async function loadLabels(actorUserId: number) {
  const lists = await getLookupLists([PRIORITY_LIST, STATUS_LIST], actorUserId);
  const labels = (key: typeof PRIORITY_LIST | typeof STATUS_LIST) =>
    (lists[key]?.options ?? []).map((option) => option.label);
  return { priorities: labels(PRIORITY_LIST), statuses: labels(STATUS_LIST) };
}

async function applyPlan(
  tx: DbTransaction,
  projectId: number,
  actorUserId: number,
  plan: WbsPlan,
): Promise<void> {
  const ids = new Map<string, number>([...plan.localRows].map(([uid, row]) => [uid, row.id]));
  const idOf = (uid: string) => {
    const id = ids.get(uid);
    if (id === undefined) throw new Error("A work item was used before it was written");
    return id;
  };
  const call = (proc: string, params: ProcParams) =>
    execProcTx(tx, proc, { ...params, ActorUserId: actorUserId });

  const currentRow = async (id: number) =>
    liveSummarySchema.parse(
      (await call("usp_KeyDeliverable_GetById", { KeyDeliverableId: id }))[0],
    );

  // Un-milestone updates must run before creates so SQL permits adding children under them.
  for (const op of plan.updates) {
    if (!op.endMilestone) continue;
    const id = idOf(op.uid);
    const live = await currentRow(id);
    await call("usp_KeyDeliverable_SetMilestone", {
      KeyDeliverableId: id,
      IsMilestone: false,
      RowVer: live.RowVer,
    });
  }

  for (const op of plan.creates) {
    const [row] = await call("usp_KeyDeliverable_Create", {
      ProjectId: projectId,
      KeyRequirement: op.title,
      RequestedDate: op.requestedDate,
      StartDate: op.startDate,
      Deadline: op.deadline,
      ActualDate: op.actualDate,
      AssigneeIds: null,
      Priority: op.priority,
      Status: op.status,
      Color: op.color,
      ParentKeyDeliverableId: op.parentUid === null ? null : idOf(op.parentUid),
      AfterKeyDeliverableId: null,
      IsMilestone: op.isMilestone,
      Budget: op.budget,
      ExportUid: op.uid,
    });
    const made = madeSchema.parse(row);
    ids.set(op.uid, made.KeyDeliverableId);
    if (op.note !== null) {
      await call("usp_KeyDeliverable_SetNote", {
        KeyDeliverableId: made.KeyDeliverableId,
        Note: op.note,
        RowVer: made.RowVer,
      });
    }
  }

  for (const op of plan.updates) {
    await applyUpdate(op, idOf(op.uid), call, currentRow, projectId);
  }

  for (const op of plan.links) {
    await call("usp_KeyDeliverableDependency_Link", {
      PredecessorId: idOf(op.predecessorUid),
      SuccessorId: idOf(op.successorUid),
      DependencyType: op.type,
      LagDays: op.lagDays,
    });
  }
}

type Call = (proc: string, params: ProcParams) => Promise<unknown[]>;

async function applyUpdate(
  op: UpdateOp,
  id: number,
  call: Call,
  currentRow: (id: number) => Promise<z.infer<typeof liveSummarySchema>>,
  projectId: number,
): Promise<void> {
  let known: number | null = null;
  const version = async () => (known ??= (await currentRow(id)).RowVer);
  const step = async (proc: string, params: ProcParams) => {
    const answer = await call(proc, { KeyDeliverableId: id, ...params, RowVer: await version() });
    const parsed = versionSchema.safeParse(answer[0]);
    known = parsed.success ? parsed.data.RowVer : null;
  };

  if (op.dates) {
    await step("usp_KeyDeliverable_Reschedule", {
      StartDate: op.dates.startDate,
      Deadline: op.dates.deadline,
    });
  }
  if (op.makeMilestone) await step("usp_KeyDeliverable_SetMilestone", { IsMilestone: true });
  if (op.full) {
    let deadline: string | Date | null = op.full.deadline;
    let budget: number | null = op.full.budget;
    if (op.full.summary) {
      // Child creates or reschedules earlier in this transaction may have rolled up new
      // Deadline / Budget values; read them live so usp_KeyDeliverable_Update accepts them.
      const live = await currentRow(id);
      known = live.RowVer;
      if (live.Deadline !== undefined) deadline = live.Deadline;
      if (live.Budget !== undefined) budget = live.Budget;
    }
    await step("usp_KeyDeliverable_Update", {
      ProjectId: projectId,
      KeyRequirement: op.full.title,
      RequestedDate: op.full.requestedDate,
      StartDate: null,
      Deadline: deadline,
      ActualDate: op.full.actualDate,
      AssigneeIds: op.full.assigneeIds,
      Priority: op.full.priority,
      Status: op.full.status,
      Color: op.full.color,
      ColorSet: op.full.colorSet,
      Budget: budget,
      BudgetSet: op.full.budgetSet,
    });
  } else {
    if (op.rename !== null) await step("usp_KeyDeliverable_Rename", { KeyRequirement: op.rename });
    if (op.setStatus !== null) await step("usp_KeyDeliverable_SetStatus", { Status: op.setStatus });
  }
  if (op.note !== null) await step("usp_KeyDeliverable_SetNote", { Note: op.note });
}

export const wbsTransfer = defineTransfer({
  key: "wbs",
  schemaVersion: WBS_SCHEMA_VERSION,
  payloadSchema: wbsPayloadSchema,
  migrations: {},

  async buildPayload(ctx) {
    const { rows, dependencies } = await loadRows(ctx.projectId, ctx.actorUserId);
    const items: WbsEntry[] = rows
      .filter((row) => !row.IsDeleted)
      .sort((a, b) => a.SortOrder - b.SortOrder)
      .map((row) => ({
        uid: lower(row.ExportUid),
        parentUid: row.ParentExportUid === null ? null : lower(row.ParentExportUid),
        title: row.KeyRequirement,
        requestedDate: row.RequestedDate,
        startDate: row.StartDate,
        deadline: row.Deadline,
        actualDate: row.ActualDate,
        priority: row.Priority,
        status: row.Status,
        color: row.Color as WbsEntry["color"],
        isMilestone: row.IsMilestone,
        budget: row.Budget,
        note: row.Note,
      }));
    return {
      items,
      dependencies: dependencies.map((link) => ({
        predecessorUid: lower(link.PredecessorExportUid),
        successorUid: lower(link.SuccessorExportUid),
        type: link.DependencyType,
        lagDays: link.LagDays,
      })),
    };
  },

  async plan(ctx, payload, file) {
    const { rows, dependencies } = await loadRows(ctx.projectId, ctx.actorUserId);
    const { priorities, statuses } = await loadLabels(ctx.actorUserId);
    const local: LocalWbs[] = rows.map((row) => ({
      id: row.KeyDeliverableId,
      uid: lower(row.ExportUid),
      parentUid: row.ParentExportUid === null ? null : lower(row.ParentExportUid),
      title: row.KeyRequirement,
      requestedDate: row.RequestedDate,
      startDate: row.StartDate,
      deadline: row.Deadline,
      actualDate: row.ActualDate,
      priority: row.Priority,
      status: row.Status,
      color: row.Color,
      isMilestone: row.IsMilestone,
      budget: row.Budget,
      note: row.Note,
      hasChildren: row.HasChildren,
      assigneeIds: row.AssigneeIds,
      isDeleted: row.IsDeleted,
      updatedAtMs: row.UpdatedAtUtc.getTime(),
      rowVer: row.RowVer,
    }));
    const plan = planWbs({
      local,
      localDependencies: dependencies.map((link) => ({
        predecessorUid: lower(link.PredecessorExportUid),
        successorUid: lower(link.SuccessorExportUid),
      })),
      entries: payload.items,
      dependencies: payload.dependencies,
      priorities,
      statuses,
      exportedAtMs: Date.parse(file.exportedAtUtc),
    });
    return {
      report: plan.report,
      apply: (tx, projectId) => applyPlan(tx, projectId, ctx.actorUserId, plan),
    };
  },
});
