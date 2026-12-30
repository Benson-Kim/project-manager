-- usp_TodoItem_List — paged/filtered list per ADR-0016. Search columns: TodoItem, Assignee. Sort whitelist: DueDate, Priority, Status, StartDate.
-- Filter params: @Status (exact match), @Priority (exact match), @ProjectOrActivity (exact match),
--   @WithoutProject (1 = only project-less to-dos; the cross-project page's "No project" filter),
--   @Unscheduled (1 = only to-dos with no planner slot; the planner's to-do panel). SortBy
--   TodoItemId desc = newest first.
-- Row-level access: a supplied @ProjectId must be readable (dbo.usp_Project_AssertAccess ->
--   FORBIDDEN_ROW 50003); rows follow the to-do rule (dbo.ufn_TodoItem_AccessLevel, ADR-0021).
--   LIKE wildcards in @Search are escaped.
-- ActorAccess (ADR-0023): the actor's level on each to-do under that rule; the datasheet uses it to
--   decide per row whether cells are editable, and a row is listed when the actor has a level on it.
--   ProjectName feeds the cross-project grid's Project column. Repeats: the to-do has a repeat rule
--   (app.TodoRecurrence, ADR-0059), which the list shows as a badge. A series also returns its rule
--   and, as JSON, its occurrence rows from @OpenSince on, so the app can show and judge it on its
--   earliest open occurrence (ADR-0059 decision 5); the rule is expanded in the app, never in SQL.
-- Entity app.TodoItem (source: tblTodoList (core; alert columns → TodoAlert)). Module: todo-items (#20).
-- ActorGrants / ActorRevokes (ADR-0024): the actor's per-person overrides of 'todo-items' in the
--   row's project (dbo.ufn_Permission_Overrides), so the datasheet gates cells as the procs do.
-- ScheduledStart / ScheduledEnd: the to-do's planner slot (migration 082), which the list marks.
-- CustomCellsJson: on one project's list, each row's values in the columns that project added
--   (ufn_TodoItem_CustomCells); NULL on the cross-project list, which shows no added columns.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoItem_List
    @ActorUserId       INT,
    @ProjectId         INT           = NULL,
    @Search            NVARCHAR(100) = NULL,
    @SortBy            NVARCHAR(50)  = NULL,
    @SortDir           VARCHAR(4)    = 'asc',
    @Page              INT           = 1,
    @PageSize          INT           = 25,
    @Status            NVARCHAR(255) = NULL,
    @Priority          NVARCHAR(255) = NULL,
    @ProjectOrActivity NVARCHAR(50)  = NULL,
    @WithoutProject    BIT           = 0,
    @Unscheduled       BIT           = 0
AS
BEGIN
    SET NOCOUNT ON;

    -- The actor's role is read from auth.User, never trusted from the caller.
    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    SET @Page     = CASE WHEN @Page IS NULL OR @Page < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN @PageSize IS NULL OR @PageSize < 1 THEN 1
                         WHEN @PageSize > 100 THEN 100 ELSE @PageSize END;
    SET @SortDir  = CASE WHEN LOWER(@SortDir) = 'desc' THEN 'desc' ELSE 'asc' END;

    IF @ProjectId IS NOT NULL
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer', @Permission = N'todo-items:read';

    -- Open occurrences count from the last 31 days; one day more covers the user's time zone.
    DECLARE @OpenSince DATE = DATEADD(DAY, -32, CAST(SYSUTCDATETIME() AS DATE));

    IF @Search IS NOT NULL
        SET @Search = REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[');

    SELECT TodoItemId,
           [ProjectId],
           (SELECT p.ProjectName FROM app.Project p WHERE p.ProjectId = TodoItem.ProjectId) AS ProjectName,
           [DailyActivityId],
           [ProjectOrActivity],
           [TodoItem],
           [StartDate],
           [DueDate],
           [Priority],
           [Status],
           [Assignee],
           [TodoType],
           [AssigneePersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = TodoItem.AssigneePersonId) AS AssigneePersonName,
           [EffortHours],
           [Notes],
           [SortKey],
           CAST(CASE WHEN EXISTS (SELECT 1 FROM app.TodoRecurrence r WHERE r.TodoItemId = TodoItem.TodoItemId)
                     THEN 1 ELSE 0 END AS BIT) AS Repeats,
           -- The day of the actor's alert still waiting on the to-do, on the terms it fires on
           -- (usp_Todo_GetDueAlerts, as usp_Todo_ListCalendar marks it), else NULL: every view
           -- draws the same bell from it.
           (SELECT MIN(al.AlertDay)
            FROM app.TodoAlert al
            WHERE al.TodoItemId = TodoItem.TodoItemId
              AND al.IsDeleted = 0
              AND al.IsDismissed = 0
              AND al.AlertDay IS NOT NULL
              AND (TodoItem.[Status] IS NULL OR TodoItem.[Status] NOT IN (N'Completed', N'Cancelled'))
              AND (al.RecipientUserId = @ActorUserId
                   OR (al.RecipientUserId IS NULL
                       AND (al.CreatedBy = @ActorUserId OR TodoItem.CreatedBy = @ActorUserId)))) AS AlertDay,
           rec.RepeatUnit, rec.RepeatEvery, rec.StartTime, rec.Weekdays, rec.MonthMode, rec.Ordinal,
           rec.[Weekday], rec.EndsOn, rec.EndsAfter, rec.MonthDay, rec.ScheduleBasis,
           rec.WeekendHandling, rec.YearMonth, rec.YearDay,
           CASE WHEN rec.RepeatUnit IS NOT NULL THEN
               (SELECT o.OccursAt, o.[Status], o.MovedTo, o.IsSkipped
                FROM app.TodoOccurrence o
                WHERE o.TodoItemId = TodoItem.TodoItemId
                  AND (o.OccursAt >= @OpenSince OR o.MovedTo >= @OpenSince)
                FOR JSON PATH, INCLUDE_NULL_VALUES)
           END AS Occurrences,
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer,
           CASE WHEN @ProjectId IS NOT NULL THEN dbo.ufn_TodoItem_CustomCells(TodoItem.TodoItemId) END AS CustomCellsJson,
           ScheduledStart,
           ScheduledEnd,
           acc.AccessLevel AS ActorAccess,
           ov.Grants AS ActorGrants,
           ov.Revokes AS ActorRevokes,
           TotalCount = COUNT(*) OVER ()
    FROM app.TodoItem
    CROSS APPLY dbo.ufn_TodoItem_AccessLevel(@ActorRole, @ActorUserId, TodoItem.ProjectId, TodoItem.CreatedBy, TodoItem.AssigneePersonId) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, TodoItem.ProjectId, N'todo-items') cr
    OUTER APPLY dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, TodoItem.ProjectId, N'todo-items') ov
    OUTER APPLY (SELECT r.RepeatUnit, r.RepeatEvery, r.StartTime, r.Weekdays, r.MonthMode, r.Ordinal,
                        r.[Weekday], r.EndsOn, r.EndsAfter, r.MonthDay, r.ScheduleBasis,
                        r.WeekendHandling, r.YearMonth, r.YearDay
                 FROM app.TodoRecurrence r WHERE r.TodoItemId = TodoItem.TodoItemId) rec
    OUTER APPLY (SELECT lp.DisplayName AS AssigneeLinkedName FROM app.Person AS lp WHERE lp.PersonId = TodoItem.AssigneePersonId) AS assigneep
    WHERE IsDeleted = 0
      AND (@ProjectId         IS NULL OR ProjectId         = @ProjectId)
      AND (ISNULL(@WithoutProject, 0) = 0 OR ProjectId IS NULL)
      AND (ISNULL(@Unscheduled, 0) = 0 OR ScheduledStart IS NULL)
      AND (@Search            IS NULL
           OR [TodoItem] LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR COALESCE(assigneep.AssigneeLinkedName, TodoItem.[Assignee]) LIKE N'%' + @Search + N'%' ESCAPE N'\')
      AND (@Status            IS NULL OR [Status]           = @Status)
      AND (@Priority          IS NULL OR [Priority]         = @Priority)
      AND (@ProjectOrActivity IS NULL OR [ProjectOrActivity] = @ProjectOrActivity)
      -- Visibility = the to-do rule (ADR-0021): Admin sees all; otherwise your own to-dos outside
      -- any project or in projects you are assigned to, plus every to-do of the projects you manage.
      AND acc.AccessLevel IS NOT NULL
      AND cr.CanRead = 1
    ORDER BY
        CASE WHEN @SortBy = N'DueDate'    AND @SortDir = 'asc'  THEN [DueDate]    END ASC,
        CASE WHEN @SortBy = N'DueDate'    AND @SortDir = 'desc' THEN [DueDate]    END DESC,
        CASE WHEN @SortBy = N'Priority'   AND @SortDir = 'asc'  THEN [Priority]   END ASC,
        CASE WHEN @SortBy = N'Priority'   AND @SortDir = 'desc' THEN [Priority]   END DESC,
        CASE WHEN @SortBy = N'Status'     AND @SortDir = 'asc'  THEN [Status]     END ASC,
        CASE WHEN @SortBy = N'Status'     AND @SortDir = 'desc' THEN [Status]     END DESC,
        CASE WHEN @SortBy = N'StartDate'  AND @SortDir = 'asc'  THEN [StartDate]  END ASC,
        CASE WHEN @SortBy = N'StartDate'  AND @SortDir = 'desc' THEN [StartDate]  END DESC,
        CASE WHEN @SortBy = N'SortKey'    AND @SortDir = 'asc'  THEN [SortKey]    END ASC,
        CASE WHEN @SortBy = N'SortKey'    AND @SortDir = 'desc' THEN [SortKey]    END DESC,
        CASE WHEN @SortBy = N'TodoItemId' AND @SortDir = 'desc' THEN TodoItemId   END DESC,
        TodoItemId ASC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
