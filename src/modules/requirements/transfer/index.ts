import { z } from "zod";
import { execProcSets, execProcTx, type DbTransaction, type ProcParams } from "@/lib/db";
import { rowVerSchema } from "@/modules/projects/schemas/project";
import { defineTransfer } from "@/modules/transfer/registry";
import { moscowSchema } from "../schemas/moscow";
import { requirementTypeSchema } from "../schemas/requirement-types";
import {
  REQUIREMENTS_SCHEMA_VERSION,
  requirementsPayloadSchema,
  type RequirementEntry,
} from "./payload";
import { planRequirements, type LocalRequirement, type RequirementPlan } from "./planner";

const rowSchema = z.object({
  RequirementId: z.number().int(),
  ExportUid: z.string(),
  ParentExportUid: z.string().nullable(),
  RequirementType: requirementTypeSchema,
  Requirement: z.string(),
  IsMet: z.boolean(),
  MoSCoW: moscowSchema.nullable(),
  AcceptanceCriteria: z.string().nullable(),
  EstimateDays: z.coerce.number().nullable(),
  IsDeleted: z.boolean(),
  UpdatedAtUtc: z.date(),
  RowVer: rowVerSchema,
});
const linkSchema = z.object({ ExportUid: z.string(), ValidatesExportUid: z.string() });
const ruleSchema = z.object({ DownstreamType: z.string(), UpstreamType: z.string() });
const madeSchema = z.object({
  RequirementId: z.number().int(),
  RowVer: rowVerSchema,
  RequirementType: z.string(),
  Requirement: z.string(),
  IsMet: z.boolean(),
});
const versionSchema = z.object({ RowVer: rowVerSchema });

const lower = (uid: string) => uid.toLowerCase();

async function loadRows(projectId: number | null, actorUserId: number) {
  if (projectId === null) return { rows: [], links: [] };
  const [rows = [], links = []] = await execProcSets("usp_Requirement_ListForTransfer", {
    ProjectId: projectId,
    ActorUserId: actorUserId,
  });
  return { rows: z.array(rowSchema).parse(rows), links: z.array(linkSchema).parse(links) };
}

async function applyPlan(
  tx: DbTransaction,
  projectId: number,
  actorUserId: number,
  plan: RequirementPlan,
): Promise<void> {
  const ids = new Map<string, { id: number; rowVer: number }>(plan.localRows);
  const made = new Map<string, { type: string; requirement: string; isMet: boolean }>();
  const known = (uid: string) => {
    const row = ids.get(uid);
    if (!row) throw new Error("A requirement was used before it was written");
    return row;
  };
  const idList = (uids: string[]) => JSON.stringify(uids.map((uid) => known(uid).id));
  const version = async (proc: string, params: ProcParams) =>
    versionSchema.parse((await execProcTx(tx, proc, { ...params, ActorUserId: actorUserId }))[0])
      .RowVer;

  for (const op of plan.creates) {
    const [row] = await execProcTx(tx, "usp_Requirement_Create", {
      ProjectId: projectId,
      RequirementType: op.type,
      Requirement: op.requirement,
      IsMet: op.isMet,
      ParentRequirementId: op.parentUid === null ? null : known(op.parentUid).id,
      ValidatesIds: null,
      KeyDeliverableIds: null,
      MoSCoW: op.moscow,
      AcceptanceCriteria: op.acceptanceCriteria,
      EstimateDays: op.estimateDays,
      OwnerStakeholderId: null,
      ExportUid: op.uid,
      ActorUserId: actorUserId,
    });
    const answer = madeSchema.parse(row);
    ids.set(op.uid, { id: answer.RequirementId, rowVer: answer.RowVer });
    made.set(op.uid, {
      type: answer.RequirementType,
      requirement: answer.Requirement,
      isMet: answer.IsMet,
    });
  }

  for (const op of plan.updates) {
    const row = known(op.uid);
    let rowVer = row.rowVer;
    if (op.rowChanged || op.links !== null) {
      rowVer = await version("usp_Requirement_Update", {
        RequirementId: row.id,
        RequirementType: op.type,
        Requirement: op.requirement,
        IsMet: op.isMet,
        ValidatesSet: op.links === null ? 0 : 1,
        ValidatesIds: op.links === null ? null : idList(op.links),
        DeliverablesSet: 0,
        KeyDeliverableIds: null,
        RowVer: rowVer,
      });
    }
    if (op.moscow) {
      rowVer = await version("usp_Requirement_SetMoSCoW", {
        RequirementId: row.id,
        MoSCoW: op.moscow.value,
        RowVer: rowVer,
      });
    }
    if (op.planning) {
      rowVer = await version("usp_Requirement_SetPlanning", {
        RequirementId: row.id,
        AcceptanceCriteria: op.planning.acceptanceCriteria,
        EstimateDays: op.planning.estimateDays,
        OwnerStakeholderId: null,
        RowVer: rowVer,
      });
    }
    ids.set(op.uid, { id: row.id, rowVer });
  }

  for (const op of plan.createdLinks) {
    const row = known(op.uid);
    const values = made.get(op.uid);
    if (!values) throw new Error("A requirement was linked before it was written");
    await version("usp_Requirement_Update", {
      RequirementId: row.id,
      RequirementType: values.type,
      Requirement: values.requirement,
      IsMet: values.isMet,
      ValidatesSet: 1,
      ValidatesIds: idList(op.links),
      DeliverablesSet: 0,
      KeyDeliverableIds: null,
      RowVer: row.rowVer,
    });
  }
}

export const requirementsTransfer = defineTransfer({
  key: "requirements",
  schemaVersion: REQUIREMENTS_SCHEMA_VERSION,
  payloadSchema: requirementsPayloadSchema,
  migrations: {},

  async buildPayload(ctx) {
    const { rows, links } = await loadRows(ctx.projectId, ctx.actorUserId);
    const linksOf = new Map<string, string[]>();
    for (const link of links) {
      const list = linksOf.get(lower(link.ExportUid)) ?? [];
      list.push(lower(link.ValidatesExportUid));
      linksOf.set(lower(link.ExportUid), list);
    }
    const requirements: RequirementEntry[] = rows
      .filter((row) => !row.IsDeleted)
      .map((row) => ({
        uid: lower(row.ExportUid),
        type: row.RequirementType,
        parentUid: row.ParentExportUid === null ? null : lower(row.ParentExportUid),
        requirement: row.Requirement,
        isMet: row.IsMet,
        moscow: row.MoSCoW,
        acceptanceCriteria: row.AcceptanceCriteria,
        estimateDays: row.EstimateDays,
        validatesUids: linksOf.get(lower(row.ExportUid)) ?? [],
      }));
    return { requirements };
  },

  async plan(ctx, payload, file) {
    const { rows, links } = await loadRows(ctx.projectId, ctx.actorUserId);
    const rules = z
      .array(ruleSchema)
      .parse(
        (await execProcSets("usp_RequirementLinkRule_List", { ActorUserId: ctx.actorUserId }))[0] ??
          [],
      );
    const local: LocalRequirement[] = rows.map((row) => ({
      id: row.RequirementId,
      uid: lower(row.ExportUid),
      parentUid: row.ParentExportUid === null ? null : lower(row.ParentExportUid),
      type: row.RequirementType,
      requirement: row.Requirement,
      isMet: row.IsMet,
      moscow: row.MoSCoW,
      acceptanceCriteria: row.AcceptanceCriteria,
      estimateDays: row.EstimateDays,
      isDeleted: row.IsDeleted,
      updatedAtMs: row.UpdatedAtUtc.getTime(),
      rowVer: row.RowVer,
    }));
    const plan = planRequirements({
      local,
      localLinks: links.map((link) => ({
        uid: lower(link.ExportUid),
        validatesUid: lower(link.ValidatesExportUid),
      })),
      rules: rules.map((rule) => ({
        downstreamType: rule.DownstreamType,
        upstreamType: rule.UpstreamType,
      })),
      entries: payload.requirements,
      exportedAtMs: Date.parse(file.exportedAtUtc),
    });
    return {
      report: plan.report,
      apply: (tx, projectId) => applyPlan(tx, projectId, ctx.actorUserId, plan),
    };
  },
});
