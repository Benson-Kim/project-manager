import { execProc } from "@/lib/db";
import {
  lessonRowSchema,
  portfolioLessonRowSchema,
  type CreateLessonParsed,
  type DeleteLessonParsed,
  type Lesson,
  type PortfolioLesson,
  type UpdateLessonParsed,
} from "../schemas/lesson";
import { readAllPages } from "./paging";

/**
 * Lessons repository (ADR-0002) — stored procedures only, every row zod-parsed at the boundary.
 * Each function takes already-parsed input and never re-parses it. The procs decide who may
 * write: a lesson needs the project's Manager, as the rest of the governance registers do.
 */

/** One page of the log, matching the proc's 100-row ceiling so paging stays exact. */
const PAGE_SIZE = 100;

export async function listLessons(projectId: number, actorUserId: number): Promise<Lesson[]> {
  const rows = await readAllPages<{ TotalCount?: number }>(
    (page, pageSize) =>
      execProc("usp_Lesson_List", {
        ActorUserId: actorUserId,
        ProjectId: projectId,
        SortBy: "DateLogged",
        SortDir: "desc",
        Page: page,
        PageSize: pageSize,
      }),
    PAGE_SIZE,
  );
  return rows.map((row) => lessonRowSchema.parse(row));
}

/**
 * The cross-project lessons library. The proc takes no project: it returns rows of every project
 * the actor can reach, newest first, so a new project can read what earlier ones learned.
 */
export async function listPortfolioLessons(
  actorUserId: number,
  pageSize: number = PAGE_SIZE,
): Promise<PortfolioLesson[]> {
  const capped = Math.min(Math.max(1, pageSize), PAGE_SIZE);
  const rows = await readAllPages<{ TotalCount?: number }>(
    (page, size) =>
      execProc("usp_Lesson_ListPortfolio", {
        ActorUserId: actorUserId,
        Page: page,
        PageSize: size,
      }),
    capped,
  );
  return rows.map((row) => portfolioLessonRowSchema.parse(row));
}

export async function createLesson(
  input: CreateLessonParsed,
  actorUserId: number,
): Promise<Lesson> {
  const rows = await execProc("usp_Lesson_Create", {
    ProjectId: input.projectId,
    DateLogged: input.dateLogged,
    LoggedBy: input.loggedBy,
    EventText: input.eventText,
    Recommendations: input.recommendations,
    StageId: input.stageId ?? null,
    Audience: input.audience,
    Polarity: input.polarity,
    EffectText: input.effectText,
    CausesTrigger: input.causesTrigger,
    EarlyWarnings: input.earlyWarnings,
    IdentifiedAsRisk: input.identifiedAsRisk,
    RiskIssueId: input.riskIssueId ?? null,
    ActionOwner: input.actionOwner,
    ActionOwnerPersonId: input.actionOwnerPersonId,
    LoggedByPersonId: input.loggedByPersonId,
    ActionStatus: input.actionStatus,
    ActorUserId: actorUserId,
  });
  return lessonRowSchema.parse(rows[0]);
}

export async function updateLesson(
  input: UpdateLessonParsed,
  actorUserId: number,
): Promise<Lesson> {
  const rows = await execProc("usp_Lesson_Update", {
    LessonId: input.lessonId,
    RowVer: input.rowVer,
    DateLogged: input.dateLogged,
    LoggedBy: input.loggedBy,
    EventText: input.eventText,
    Recommendations: input.recommendations,
    StageId: input.stageId ?? null,
    Audience: input.audience,
    Polarity: input.polarity,
    EffectText: input.effectText,
    CausesTrigger: input.causesTrigger,
    EarlyWarnings: input.earlyWarnings,
    IdentifiedAsRisk: input.identifiedAsRisk,
    RiskIssueId: input.riskIssueId ?? null,
    ActionOwner: input.actionOwner,
    ActionOwnerPersonId: input.actionOwnerPersonId,
    LoggedByPersonId: input.loggedByPersonId,
    ActionStatus: input.actionStatus,
    ActorUserId: actorUserId,
  });
  return lessonRowSchema.parse(rows[0]);
}

export async function deleteLesson(input: DeleteLessonParsed, actorUserId: number): Promise<void> {
  await execProc("usp_Lesson_Delete", {
    LessonId: input.lessonId,
    RowVer: input.rowVer,
    ActorUserId: actorUserId,
  });
}
