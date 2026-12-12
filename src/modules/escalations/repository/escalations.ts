import { execProc } from "@/lib/db";
import { stageBreaches } from "../domain/stage-breaches";
import {
  dismissEscalationAlertInput,
  escalationAlertRowSchema,
  escalationRuleRowSchema,
  stageReadingRowSchema,
  upsertEscalationRuleInput,
  type EscalationAlert,
  type EscalationRule,
  type UpsertEscalationRuleInput,
} from "../schemas/escalation";

/**
 * Escalations: stored procedures only. The procs hold every rule (Viewer to read a project's
 * settings, Manager to change them, own alerts only, every alert re-checked for access as it is
 * read); the evaluation is a set-based system run with no actor.
 */

/** One row per rule kind; a kind never set comes back off with its suggested threshold. */
export async function listEscalationRules(
  projectId: number,
  actorUserId: number,
): Promise<EscalationRule[]> {
  const rows = await execProc("usp_EscalationRule_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
  });
  return rows.map((row) => escalationRuleRowSchema.parse(row));
}

/** Turn one kind on or off, or change its threshold (CONFLICT on a stale RowVer). */
export async function upsertEscalationRule(
  input: UpsertEscalationRuleInput,
  actorUserId: number,
): Promise<EscalationRule> {
  const parsed = upsertEscalationRuleInput.parse(input);
  const rows = await execProc("usp_EscalationRule_Upsert", {
    ActorUserId: actorUserId,
    ProjectId: parsed.projectId,
    RuleKind: parsed.ruleKind,
    IsEnabled: parsed.isEnabled,
    ThresholdDays: parsed.thresholdDays,
    ThresholdPct: parsed.thresholdPct,
    RowVer: parsed.rowVer,
  });
  return escalationRuleRowSchema.parse(rows[0]);
}

/** The actor's own alerts, newest first; dismissed ones only when asked for. */
export async function listEscalationAlerts(
  actorUserId: number,
  includeDismissed = false,
): Promise<EscalationAlert[]> {
  const rows = await execProc("usp_EscalationAlert_ListForActor", {
    ActorUserId: actorUserId,
    IncludeDismissed: includeDismissed,
  });
  return rows.map((row) => escalationAlertRowSchema.parse(row));
}

export async function dismissEscalationAlert(
  input: { escalationAlertId: number },
  actorUserId: number,
): Promise<{ escalationAlertId: number }> {
  const { escalationAlertId } = dismissEscalationAlertInput.parse(input);
  await execProc("usp_EscalationAlert_Dismiss", {
    ActorUserId: actorUserId,
    EscalationAlertId: escalationAlertId,
  });
  return { escalationAlertId };
}

/** The system run over every live project: raises each alert once, however often it runs. */
export async function evaluateEscalations(projectId: number | null = null): Promise<number> {
  const stages = await execProc("usp_Escalation_ListStageReadings", { ProjectId: projectId });
  const breaches = stageBreaches(stages.map((row) => stageReadingRowSchema.parse(row)));
  const rows = await execProc("usp_Escalation_Evaluate", {
    ProjectId: projectId,
    StageBreaches: breaches.length > 0 ? JSON.stringify(breaches) : null,
  });
  return rows.length;
}
