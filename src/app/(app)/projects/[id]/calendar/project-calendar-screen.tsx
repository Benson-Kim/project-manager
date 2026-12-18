import { buttonClass } from "@/components/ui/button-styles";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { flattenSearchParams } from "@/lib/list-params";
import { messages } from "@/lib/messages";
import { orNotFound } from "@/lib/row-access";
import { viewerToday } from "@/lib/viewer-day";
import { projectLinkAddress } from "@/modules/calendar-sync/feed-origin";
import { FeedTokenPanel } from "@/modules/project-calendar/components/feed-token-panel";
import { ProjectCalendarView } from "@/modules/project-calendar/components/project-calendar-view";
import {
  listFeedTokens,
  listProjectCalendar,
} from "@/modules/project-calendar/repository/project-calendar";
import {
  parseCalendarKinds,
  weekStart,
  type CalendarPageState,
} from "@/modules/project-calendar/schemas/project-calendar";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { calendarDay, calendarMonth, monthGrid } from "@/modules/todo-items/calendar";
import { addDays } from "@/modules/todo-items/planner";

const C = messages.projectCalendar;

/** The two faces of a project's calendar: its to-dos (with the planner) and everything dated. */
export function ProjectCalendarTabs({
  projectId,
  current,
}: {
  projectId: number;
  current: "todos" | "project";
}) {
  const tab = (value: "todos" | "project", href: string, label: string) => (
    <Link
      href={href}
      aria-current={current === value ? "page" : undefined}
      data-testid={`project-calendar-tab-${value}`}
      className={`inline-flex min-h-control items-center border-b-2 px-3 text-sm ${
        current === value
          ? "border-accent font-medium text-ink"
          : "border-transparent text-ink-muted hover:text-ink"
      }`}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label={C.tabsLabel} className="flex gap-1 border-b border-line">
      {tab("todos", `/projects/${projectId}/calendar`, C.tabTodos)}
      {tab("project", `/projects/${projectId}/calendar?view=project`, C.tabProject)}
    </nav>
  );
}

/** Everything dated in the project in one month or week, plus the viewer's calendar links. */
export async function ProjectCalendarScreen({
  projectId,
  raw,
}: {
  projectId: number;
  raw: Record<string, string | string[] | undefined>;
}) {
  const session = await auth.requireSession();
  const allows = await getProjectPermissions(projectId, session.userId);
  if (!allows("projects:read")) notFound();

  const flat = flattenSearchParams(raw);
  const today = await viewerToday();
  const kinds = parseCalendarKinds(raw.kinds);

  let state: CalendarPageState;
  let days: string[];
  let previous: string;
  let next: string;
  let month: string | null = null;
  if (flat.span === "week") {
    const start = weekStart(calendarDay(flat.week) ?? today);
    days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    state = { span: "week", anchor: start, kinds };
    previous = addDays(start, -7);
    next = addDays(start, 7);
  } else {
    month = calendarMonth(flat.month, today);
    const grid = monthGrid(month);
    days = grid.days;
    state = { span: "month", anchor: month, kinds };
    previous = grid.previous;
    next = grid.next;
  }

  const [items, ownTokens] = await Promise.all([
    orNotFound(
      listProjectCalendar(
        {
          projectId,
          from: days[0]!,
          to: days[days.length - 1]!,
          kinds: kinds.length > 0 ? kinds : undefined,
        },
        session.userId,
      ),
    ),
    listFeedTokens(session.userId).catch(() => []),
  ]);

  return (
    <div className="mx-auto w-full max-w-7xl">
      <PageHeader
        title={C.heading}
        action={
          <a
            href={`/api/projects/${projectId}/calendar.ics`}
            download
            className={buttonClass("secondary")}
            data-testid="project-calendar-download"
          >
            {C.download}
          </a>
        }
      />
      <div className="mb-3">
        <ProjectCalendarTabs projectId={projectId} current="project" />
      </div>
      <ProjectCalendarView
        projectId={projectId}
        state={state}
        days={days}
        month={month}
        previous={previous}
        next={next}
        today={today}
        items={items}
      />
      <div className="mt-6">
        <FeedTokenPanel
          projectId={projectId}
          tokens={ownTokens.filter((token) => token.projectId === projectId)}
          totalLive={ownTokens.length}
          reach={projectLinkAddress()?.reach ?? null}
        />
      </div>
    </div>
  );
}
