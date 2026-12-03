import { z } from "zod";
import { execProc } from "@/lib/db";
import { mentionedStakeholderIds } from "@/lib/rich-text/mentions";
import type { MeetingWorkspace } from "../schemas/meeting";

/**
 * Keeps the index of who a meeting names (migration 106) in step with its text.
 * It is rewritten from the whole meeting after every save, not from the one box
 * that changed: a name deleted anywhere then loses its row, and no save can
 * leave the index describing text that is no longer there.
 *
 * The meeting is the record a mention points at, because that is what the
 * person is opened to — not the paragraph it was typed in.
 *
 * The proc drops any id that is not a live stakeholder of this project, so a
 * mention can never address somebody outside it, whatever the text says.
 */
export async function indexMeetingMentions(
  workspace: MeetingWorkspace,
  actorUserId: number,
): Promise<void> {
  const meeting = workspace.meeting;
  if (meeting.ProjectId == null) return;

  const text = [
    meeting.Objective,
    meeting.Description,
    meeting.Conclusion,
    ...workspace.discussionPoints.map((point) => point.DiscussionPoint),
    ...workspace.sections.map((section) => section.Body),
  ]
    .filter((value): value is string => typeof value === "string" && value !== "")
    .join(" ");

  await execProc("usp_Mention_Set", {
    EntityName: "app.Meeting",
    EntityId: meeting.MeetingId,
    ProjectId: meeting.ProjectId,
    MeetingId: meeting.MeetingId,
    StakeholderIdsJson: JSON.stringify(mentionedStakeholderIds(text)),
    ActorUserId: actorUserId,
  });
}

export const myMentionSchema = z.object({
  MentionId: z.number().int(),
  ProjectId: z.number().int(),
  ProjectName: z.string(),
  EntityName: z.string(),
  EntityId: z.number().int(),
  MeetingId: z.number().int().nullable(),
  MeetingSubject: z.string().nullable(),
  CreatedAtUtc: z.date(),
});

export interface MyMention {
  MentionId: number;
  ProjectId: number;
  ProjectName: string;
  EntityName: string;
  EntityId: number;
  MeetingId: number | null;
  MeetingSubject: string | null;
  CreatedAtUtc: Date;
}

/**
 * Where the signed-in person has been named. The proc decides who they are and
 * which projects they may see, so nothing here filters anything.
 */
export async function listMyMentions(actorUserId: number, take = 50): Promise<MyMention[]> {
  const rows = await execProc<MyMention>("usp_Mention_ListForMe", {
    ActorUserId: actorUserId,
    Take: take,
  });
  return rows.map((row) => myMentionSchema.parse(row));
}
