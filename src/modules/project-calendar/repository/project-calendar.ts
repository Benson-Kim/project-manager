import { execProc } from "@/lib/db";
import {
  calendarItemRowSchema,
  createFeedTokenInput,
  feedTokenOwnerSchema,
  feedTokenRowSchema,
  projectCalendarInput,
  revokeFeedTokenInput,
  type CalendarItem,
  type CreateFeedTokenInput,
  type FeedToken,
  type FeedTokenOwner,
  type ProjectCalendarInput,
} from "../schemas/project-calendar";

/**
 * The project calendar and its subscription links: stored procedures only. The procs hold every
 * access rule (project level, each section's read permission, visibility, the to-do rule, and
 * absences as who and which day only).
 */

/** `sharedOnly` is for a feed that leaves the team: no Internal item and no absence. */
export async function listProjectCalendar(
  input: ProjectCalendarInput,
  actorUserId: number,
  options: { sharedOnly?: boolean } = {},
): Promise<CalendarItem[]> {
  const { projectId, from, to, kinds } = projectCalendarInput.parse(input);
  const rows = await execProc("usp_ProjectCalendar_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
    From: from,
    To: to,
    Kinds: kinds ? kinds.join(",") : null,
    SharedOnly: options.sharedOnly === true,
  });
  return rows.map((row) => calendarItemRowSchema.parse(row));
}

/** The actor's own live links, newest first; with a project, only that project's. Never a hash. */
export async function listFeedTokens(
  actorUserId: number,
  projectId: number | null = null,
): Promise<FeedToken[]> {
  const rows = await execProc("usp_ProjectCalendarFeed_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
  });
  return rows.map((row) => feedTokenRowSchema.parse(row));
}

/** Keeps a new link by the SHA-256 hash of its secret; the secret itself never reaches SQL. */
export async function createFeedToken(
  input: CreateFeedTokenInput,
  link: { tokenHash: Buffer; timeZone: string },
  actorUserId: number,
): Promise<FeedToken> {
  const { projectId, label } = createFeedTokenInput.parse(input);
  const rows = await execProc("usp_ProjectCalendarFeed_Create", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
    TokenHash: link.tokenHash,
    Label: label ?? null,
    TimeZone: link.timeZone,
  });
  return feedTokenRowSchema.parse(rows[0]);
}

export async function revokeFeedToken(
  input: { calendarFeedTokenId: number },
  actorUserId: number,
): Promise<{ calendarFeedTokenId: number }> {
  const { calendarFeedTokenId } = revokeFeedTokenInput.parse(input);
  await execProc("usp_ProjectCalendarFeed_Revoke", {
    ActorUserId: actorUserId,
    CalendarFeedTokenId: calendarFeedTokenId,
  });
  return { calendarFeedTokenId };
}

/** Whose link this hash is, while it is live and its user can still read the project. */
export async function resolveFeedTokenHash(tokenHash: Buffer): Promise<FeedTokenOwner | null> {
  const rows = await execProc("usp_ProjectCalendarFeed_Resolve", { TokenHash: tokenHash });
  return rows.length > 0 ? feedTokenOwnerSchema.parse(rows[0]) : null;
}
