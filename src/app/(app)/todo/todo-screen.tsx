import { auth } from "@/lib/auth/provider";
import { withNonOutageFallback } from "@/lib/fallback";
import { flattenSearchParams, parseListParams, initialViewOf } from "@/lib/list-params";
import { listForView } from "@/lib/list-print";
import { messages } from "@/lib/messages";
import { parsePositiveInt32 } from "@/lib/parse-int32";
import { getUserPreference } from "@/lib/repositories/user-preference";
import { viewerToday, viewerWallClock } from "@/lib/viewer-day";
import { getListPreference } from "@/lib/repositories/view-preference";
import { orNull } from "@/lib/row-access";
import { calendarDay } from "@/modules/todo-items/calendar";
import { TodoCalendar } from "@/modules/todo-items/components/todo-calendar";
import { TodoPlanner } from "@/modules/todo-items/components/todo-planner";
import { TodoView } from "@/modules/todo-items/components/todo-view";
import { TodoBoard } from "@/modules/todo-items/components/todo-board";
import { AlertTriage } from "@/modules/todo-items/components/alert-triage";
import { TodoItemSheet } from "@/modules/todo-items/components/todo-item-sheet";
import {
  getUpcomingAlertRows,
  listTodoItems,
  getTodoItemById,
  type TodoListFilters,
} from "@/modules/todo-items/repository/todo-items";
import { getTodoAlertByTodoItemId } from "@/modules/todo-items/repository/todo-alerts";
import { getTodoRecurrence } from "@/modules/todo-items/repository/todo-recurrence";
import { getTodoPermissions } from "@/modules/todo-items/repository/todo-access";
import { todoColumns } from "@/modules/todo-items/repository/columns";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { loadProjectColumns } from "@/lib/custom-columns/project-columns";
import { loadTodoCalendar } from "@/modules/todo-items/queries/load-todo-calendar";
import { loadTodoPlanner } from "@/modules/todo-items/queries/load-todo-planner";
import { TODO_ITEM_LISTS, TODO_ITEM_SORT } from "@/modules/todo-items/schemas/todo-item";
import {
  canAddWith,
  filteredProjectId,
  filteredSpace,
  parseProjectFilter,
  projectPicker,
} from "@/modules/projects/project-options";
import { listProjectOptions } from "@/modules/projects/repository/projects";
import { LookupListsScope } from "@/modules/lookup-lists/components/lookup-lists-scope";
import { TimeOffProvider } from "@/modules/todo-items/components/time-off";
import { timeOffWindow } from "@/modules/todo-items/non-working-days";
import { listNonWorkingDays } from "@/modules/todo-items/repository/non-working-days";
import { loadLookupLists } from "@/modules/lookup-lists/queries/load-lookup-lists";

/**
 * The signed-in person's to-dos across projects: the list or the calendar (?view=calendar) on /todo,
 * the calendar alone on the dashboard. Upcoming alerts panel + URL-synced Sheet for
 * detail/edit/create. Todo items may be project-unscoped (ProjectId nullable), so creation is
 * allowed via ?id=new (from a calendar day with ?day=) when the user has todo-items:create.
 * Filter params (@Status, @Priority) forwarded server-side per module gap closure (#20);
 * `?project=<id>|none` narrows to one project or to personal to-dos, and the
 * datasheet's Project column moves to-dos between them.
 */
export async function TodoScreen({
  raw,
  calendarOnly,
}: {
  raw: Record<string, string | string[] | undefined>;
  calendarOnly: boolean;
}) {
  const session = await auth.requireSession();
  const flat = flattenSearchParams(raw);
  // ?view=board is the to-dos' own view; the shared list params know only grid and list.
  const isBoard = flat.view === "board" && !calendarOnly;
  const listParams = parseListParams(isBoard ? { ...raw, view: undefined } : raw, TODO_ITEM_SORT);
  // The board shows every matching to-do at once (up to the print limit), not one page.
  const effectiveParams = isBoard ? { ...listParams, page: 1, print: "all" as const } : listParams;

  const isPlanner = flat.view === "planner";
  const isCalendar = calendarOnly || flat.view === "calendar" || isPlanner;
  const isNew = flat.id === "new";
  const validSelectedId = flat.id && !isNew ? parsePositiveInt32(flat.id) : null;

  // Kick off every independent query in one parallel wave; derived queries attach without floating promises.
  const projectOptionsPromise = listProjectOptions(session.userId);
  const todayPromise = viewerToday();
  const projectFilterPromise = projectOptionsPromise.then((projectOptions) =>
    parseProjectFilter(flat.project, projectOptions),
  );
  const columnsPromise = projectFilterPromise.then((projectFilter) =>
    loadProjectColumns(
      isCalendar ? null : filteredSpace(projectFilter),
      {
        columns: todoColumns,
        permissions: getProjectPermissions,
        rights: {
          create: "todo-items:create",
          update: "todo-items:update",
          delete: "todo-items:delete",
        },
      },
      session.userId,
    ),
  );
  const timeOffAndDatedPromise = Promise.all([projectFilterPromise, todayPromise]).then(
    async ([projectFilter, today]) => {
      const timeWindow = timeOffWindow(today);
      const timeOffPromise = withNonOutageFallback(
        listNonWorkingDays(timeWindow, session.userId),
        "todo.timeOff",
        [],
      );
      const filters: TodoListFilters = {
        status: flat.status ?? null,
        priority: flat.priority ?? null,
        projectOrActivity: flat.projectOrActivity ?? null,
        withoutProject: projectFilter.kind === "none",
      };
      const [rows, calendar, planner, timeOff] = await Promise.all([
        isCalendar
          ? []
          : listForView(effectiveParams, (p, size) =>
              listTodoItems(p, session.userId, filteredProjectId(projectFilter), size, {
                ...filters,
                today,
              }),
            ),
        isCalendar && !isPlanner
          ? loadTodoCalendar(
              {
                month: flat.month,
                projectId: filteredProjectId(projectFilter),
                withoutProject: projectFilter.kind === "none",
              },
              session.userId,
              today,
              { window: timeWindow, daysPromise: timeOffPromise },
            )
          : null,
        isPlanner
          ? loadTodoPlanner(
              {
                days: flat.days,
                search: flat.find,
                projectId: filteredProjectId(projectFilter),
                withoutProject: projectFilter.kind === "none",
              },
              session.userId,
              today,
            )
          : null,
        // Everyone's time off, for the "Away" warnings in every view (ADR-0089).
        timeOffPromise,
      ]);
      return { rows, calendar, planner, timeOff };
    },
  );
  const selectedPromise =
    validSelectedId !== null
      ? orNull(getTodoItemById(validSelectedId, session.userId))
      : Promise.resolve(null);

  const [
    projectOptions,
    ,
    projectFilter,
    columns,
    { rows, calendar, planner, timeOff },
    preference,
    alerts,
    selected,
    allows,
    lookup,
    personal,
    userPreference,
    selectedAlertRaw,
    selectedRecurrenceRaw,
  ] = await Promise.all([
    projectOptionsPromise,
    todayPromise,
    projectFilterPromise,
    columnsPromise,
    timeOffAndDatedPromise,
    withNonOutageFallback(getListPreference(session.userId, "todo-items"), "todo.listPref", null),
    viewerWallClock().then((localNow) =>
      withNonOutageFallback(
        getUpcomingAlertRows(session.userId, localNow),
        "todo.upcomingAlerts",
        [],
      ),
    ),
    selectedPromise,
    selectedPromise.then((sel) => getTodoPermissions(sel, session.userId)),
    loadLookupLists(TODO_ITEM_LISTS, session),
    // The new-entry row adds personal, project-less to-dos.
    getTodoPermissions(null, session.userId),
    withNonOutageFallback(getUserPreference(session.userId), "todo.userPref", null),
    validSelectedId
      ? withNonOutageFallback(
          getTodoAlertByTodoItemId(validSelectedId, session.userId),
          "todo.selectedAlert",
          null,
        )
      : null,
    validSelectedId
      ? withNonOutageFallback(
          getTodoRecurrence(validSelectedId, session.userId),
          "todo.selectedRecurrence",
          null,
        )
      : null,
  ]);

  const selectedAlert = selected ? selectedAlertRaw : null;
  const selectedRecurrence = selected ? selectedRecurrenceRaw : null;

  const totalCount = rows[0]?.TotalCount ?? 0;
  const canCreate = allows("todo-items:create");
  const canEdit = allows("todo-items:update");
  const canDelete = allows("todo-items:delete");
  const canCreateAlert = allows("todo-alerts:create");
  const canUpdateAlert = allows("todo-alerts:update");
  const canDeleteAlert = allows("todo-alerts:delete");
  const filtersActive = Boolean(
    effectiveParams.q ||
    flat.status ||
    flat.priority ||
    flat.projectOrActivity ||
    projectFilter.kind !== "all",
  );
  const projects = projectPicker(
    projectOptions,
    "todo-items:create",
    personal("todo-items:create"),
    filteredProjectId(projectFilter),
  );

  return (
    <div className="mt-3 flex flex-col flex-1">
      {/* The top bar shows the title; the page still needs its heading for assistive tech. */}
      <h1 className="sr-only">{calendarOnly ? messages.home.title : messages.todoItems.title}</h1>
      {/* Alert triage: missed, upcoming and snoozed alerts, handled in place */}
      <AlertTriage rows={alerts} canComplete={canEdit} canUpdateAlert={canUpdateAlert} />

      <LookupListsScope {...lookup}>
        <TimeOffProvider days={timeOff}>
          {/* One card for every view (the prototype's workspace): the shared bar, then the view. */}
          <section
            data-testid="todo-workspace"
            className="mt-3 flex flex-1 flex-col rounded-xl border border-line bg-surface px-4 pb-4 shadow-xs"
          >
            {planner ? (
              <TodoPlanner
                data={planner}
                projectId={filteredProjectId(projectFilter)}
                canAdd={canCreate}
                canEdit={canEdit}
                canDelete={canDelete}
                canSetHoliday={session.role === "Admin"}
                switchable={!calendarOnly}
                projectFilterOptions={projectOptions}
              />
            ) : calendar ? (
              <TodoCalendar
                {...calendar}
                projectFilterOptions={projectOptions}
                canSetHoliday={session.role === "Admin"}
                canAdd={canCreate}
                switchable={!calendarOnly}
                exportPath="/todo/export/ics"
              />
            ) : isBoard ? (
              <TodoBoard
                rows={rows}
                projectId={filteredProjectId(projectFilter)}
                canCreate={canCreate}
                dueSoonDays={userPreference?.dueSoonDays}
                projectFilterOptions={projectOptions}
                truncated={totalCount > rows.length}
              />
            ) : (
              <TodoView
                rows={rows}
                dueSoonDays={userPreference?.dueSoonDays}
                totalCount={totalCount}
                page={effectiveParams.page}
                initialView={initialViewOf(effectiveParams.view, preference?.viewMode)}
                layout={preference?.layout}
                filtersActive={filtersActive}
                projectId={null}
                projects={projects}
                projectFilterOptions={projectOptions}
                canCreate={canAddWith(projects)}
                emptyBody={messages.todoItems.emptyGlobalBody}
                {...(columns ?? {})}
              />
            )}
          </section>

          {/* Sheet: create (project-unscoped, projectId=null) or edit when canEdit */}
          <TodoItemSheet
            todoItem={selected}
            todoAlert={selectedAlert}
            todoRecurrence={selectedRecurrence}
            isNew={isNew && canCreate}
            newDay={isNew ? calendarDay(flat.day) : null}
            alertDay={selected ? calendarDay(flat.alert) : null}
            projectId={selected?.ProjectId ?? null}
            dailyActivityOptions={[]}
            projectOptions={projectOptions}
            canEdit={isNew ? canCreate : canEdit}
            canDelete={canDelete}
            canCreateAlert={canCreateAlert}
            canUpdateAlert={canUpdateAlert}
            canDeleteAlert={canDeleteAlert}
          />
        </TimeOffProvider>
      </LookupListsScope>
    </div>
  );
}
