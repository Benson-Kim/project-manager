"use server";

import { action } from "@/lib/action";
import {
  createStakeholder,
  updateStakeholder,
  deleteStakeholder,
  getStakeholderById,
  getStakeholderUsage,
  placeStakeholder,
} from "../repository/stakeholders";
import {
  ensureTeamStakeholder,
  getTeamCandidate,
  listStakeholderOptions,
  listTeamCandidates,
} from "../repository/stakeholder-options";
import { stakeholderFormSchema, updateStakeholderFormSchema } from "../schemas/stakeholder-form";
import {
  deleteStakeholderInput,
  mentionedStakeholderInput,
  placeStakeholderInput,
  stakeholderUsageInput,
  teamCandidatesInput,
  teamMemberStakeholderInput,
} from "../schemas/stakeholder";
import { stakeholders as stakeholdersMessages } from "@/lib/messages/projects";

/** The name is the one the actor typed, so it tells them nothing they did not say. */
function createRefusal(name: string, reason: string): string {
  if (reason === "EMAIL_OF_ANOTHER_PERSON") return stakeholdersMessages.emailOfAnother;
  if (reason === "ALREADY_STAKEHOLDER")
    return `${stakeholdersMessages.alreadyStakeholder(name)} ${stakeholdersMessages.emailIfElse}`;
  return `${stakeholdersMessages.nameOnTeam(name)} ${stakeholdersMessages.chooseFromTeam}`;
}

/** Create a stakeholder (RBAC stakeholders:create — project level checked in-proc, ADR-0021; audited in-proc). */
export const createStakeholderAction = action({
  name: "stakeholders.create",
  schema: stakeholderFormSchema,
  permission: "stakeholders:create",
  // Dynamic project-scoped path — the sheet calls router.refresh() on success
  revalidate: [],
  refusals: {
    DUPLICATE: ({ firstName, lastName }, reason) =>
      createRefusal([firstName, lastName].filter(Boolean).join(" "), reason),
  },
  handler: (input, ctx) => createStakeholder(input, ctx.session.userId),
});

export const listTeamCandidatesAction = action({
  name: "stakeholders.team-candidates",
  schema: teamCandidatesInput,
  permission: "stakeholders:read",
  licence: "read",
  handler: (input, ctx) => listTeamCandidates(input.projectId, ctx.session.userId),
});

export const getTeamCandidateAction = action({
  name: "stakeholders.team-candidate",
  schema: teamMemberStakeholderInput,
  permission: "stakeholders:create",
  licence: "read",
  handler: (input, ctx) => getTeamCandidate(input, ctx.session.userId),
});

/** Picking a team member (project level checked in-proc; audited in-proc). */
export const ensureTeamStakeholderAction = action({
  name: "stakeholders.ensure-team-member",
  schema: teamMemberStakeholderInput,
  permission: "stakeholders:read",
  revalidate: [],
  handler: (input, ctx) => ensureTeamStakeholder(input, ctx.session.userId),
});

/** Update a stakeholder (RBAC stakeholders:update — project level checked in-proc, ADR-0021; audited in-proc). */
export const updateStakeholderAction = action({
  name: "stakeholders.update",
  schema: updateStakeholderFormSchema,
  permission: "stakeholders:update",
  revalidate: [],
  handler: (input, ctx) => updateStakeholder(input, ctx.session.userId),
});

/** Move a stakeholder on its project's matrix (RBAC stakeholders:update — project level checked in-proc; audited in-proc). */
export const placeStakeholderAction = action({
  name: "stakeholders.place",
  schema: placeStakeholderInput,
  permission: "stakeholders:update",
  revalidate: [],
  handler: (input, ctx) => placeStakeholder(input, ctx.session.userId),
});

/** Soft-delete a stakeholder (RBAC stakeholders:delete — project level checked in-proc, ADR-0021; audited in-proc). */
export const deleteStakeholderAction = action({
  name: "stakeholders.delete",
  schema: deleteStakeholderInput,
  permission: "stakeholders:delete",
  revalidate: [],
  handler: async (input, ctx) => {
    await deleteStakeholder(
      input.stakeholderId,
      input.rowVer,
      ctx.session.userId,
      input.reassignToStakeholderId ?? null,
    );
    return { stakeholderId: input.stakeholderId };
  },
});

/**
 * Where a stakeholder is named, read before deleting it, with the project's other stakeholders who
 * could take that work (RBAC stakeholders:read — both procs check the project in-proc).
 */
export const getStakeholderUsageAction = action({
  name: "stakeholders.usage",
  schema: stakeholderUsageInput,
  permission: "stakeholders:read",
  licence: "read",
  revalidate: [],
  handler: async (input, ctx) => {
    const usage = await getStakeholderUsage(input.stakeholderId, ctx.session.userId);
    const replacements =
      usage.length === 0
        ? []
        : (await listStakeholderOptions(input.projectId, ctx.session.userId)).filter(
            (option) => option.stakeholderId !== input.stakeholderId,
          );
    return { usage, replacements };
  },
});

/**
 * One mentioned person's overview (RBAC stakeholders:read — the proc checks the
 * project in-proc, so a mention of somebody on a project the reader cannot open
 * is not found rather than shown).
 */
export const getMentionedStakeholderAction = action({
  name: "stakeholders.mentioned",
  schema: mentionedStakeholderInput,
  permission: "stakeholders:read",
  revalidate: [],
  handler: (input, ctx) => getStakeholderById(input.stakeholderId, ctx.session.userId),
});
