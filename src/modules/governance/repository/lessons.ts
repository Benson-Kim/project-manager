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

/**
 * Lessons repository (ADR-0002) — stored procedures only, every row zod-parsed at the boundary.
 * Each function takes already-parsed input and never re-parses it. The procs decide who may
 * write: a lesson needs the project's Manager, as the rest of the governance registers do.
 */

/** A list page large enough for a project's whole log, which is a few dozen rows at most. */
const PAGE_SIZE = 100;

export async function listLessons(projectId: number, actorUserId: number): Promise<Lesson[]> {
  const rows = await execProc("usp_Lesson_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
    SortBy: "DateLogged",
    SortDir: "desc",
    Page: 1,
    PageSize: PAGE_SIZE,
  });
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
  const rows = await execProc("usp_Lesson_ListPortfolio", {
    ActorUserId: actorUserId,
    Page: 1,
    PageSize: pageSize,
  });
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
