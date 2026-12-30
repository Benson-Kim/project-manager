-- usp_Todo_GetUpcomingAlerts — what the header bell lists. Two kinds of row, both scoped to the
-- actor and to to-dos that are not Completed or Cancelled:
--   1. An alert the actor has set and not yet dealt with (app.TodoAlert, the rule of
--      usp_Todo_ListCalendar), wherever it was set from — the to-do sheet, the calendar, a
--      checklist item or a board card all write the same row. Its own due date does not matter.
--   2. Port of Access qryUpcomingAlerts (docs/source/analysis/access-database.md §5): the actor's
--      own to-dos that are overdue or due within the "Due soon" window. AlertType mirrors the
--      original IIf chain: Overdue (< today) / Approaching Deadline / Normal.
-- The window is app.UserPreference.DueSoonDays (migration 059); no row = 2 days, as in Access.
-- Row-level access follows the to-do rule (dbo.ufn_TodoItem_AccessLevel, ADR-0021), so an alert
-- addressed to the actor on a to-do they cannot read is not listed.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Todo_GetUpcomingAlerts
    @ActorUserId INT,
    @LocalNow    DATETIME2 = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @Utc DATETIME2 = SYSUTCDATETIME();
    DECLARE @Now DATETIME2 =
        CASE WHEN @LocalNow BETWEEN DATEADD(HOUR, -14, @Utc) AND DATEADD(HOUR, 14, @Utc)
             THEN @LocalNow ELSE @Utc END;
    DECLARE @Today DATE = CAST(@Now AS DATE);
    DECLARE @DueSoonDays INT = COALESCE(
        (SELECT DueSoonDays FROM app.UserPreference WHERE UserId = @ActorUserId), 2);

    -- The actor's role is read from auth.User, never trusted from the caller.
    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT TOP (500)
           t.TodoItemId,
           t.[TodoItem],
           t.[DueDate],
           t.[Priority],
           t.[Status],
           CASE
               WHEN t.[DueDate] IS NULL THEN N'Normal'
               WHEN t.[DueDate] < @Today THEN N'Overdue'
               WHEN DATEADD(DAY, -@DueSoonDays, t.[DueDate]) <= @Today THEN N'Approaching Deadline'
               ELSE N'Normal'
           END AS AlertType,
           a.TodoAlertId,
           a.[AlertDay],
           a.[AlertTime],
           a.[SnoozeCount],
           a.[MaxSnoozeCount],
           a.[IsDismissed],
           a.[SnoozeOptions],
           CAST(a.RowVer AS BIGINT) AS AlertRowVer,
           CAST(t.RowVer AS BIGINT) AS RowVer
    FROM app.TodoItem AS t
    CROSS APPLY dbo.ufn_TodoItem_AccessLevel(@ActorRole, @ActorUserId, t.ProjectId, t.CreatedBy, t.AssigneePersonId) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, t.ProjectId, N'todo-items') cr
    OUTER APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, t.ProjectId, N'todo-alerts') acr
    LEFT JOIN app.TodoAlert AS a
        ON a.TodoItemId = t.TodoItemId
       AND a.IsDeleted = 0
       AND a.IsDismissed = 0
       AND a.[AlertDay] IS NOT NULL
       AND acr.CanRead = 1
       AND (a.RecipientUserId = @ActorUserId
            OR (a.RecipientUserId IS NULL
                AND (a.CreatedBy = @ActorUserId OR t.CreatedBy = @ActorUserId)))
    WHERE t.IsDeleted = 0
      AND acc.AccessLevel IS NOT NULL
      AND cr.CanRead = 1
      AND (t.[Status] IS NULL OR t.[Status] NOT IN (N'Completed', N'Cancelled'))
      AND NOT EXISTS (SELECT 1 FROM dbo.ufn_BoardCard_IsDone(t.BoardCardId))
      AND (a.TodoAlertId IS NOT NULL
           OR (t.CreatedBy = @ActorUserId
               AND (t.[DueDate] < @Today
                    OR DATEADD(DAY, -@DueSoonDays, t.[DueDate]) <= @Today)))
    ORDER BY COALESCE(CAST(t.[DueDate] AS DATE), a.[AlertDay]) ASC,
             t.TodoItemId ASC,
             a.[AlertDay] ASC;
END;
GO
