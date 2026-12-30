-- usp_TodoItem_GetById — fetch one active app.TodoItem row; THROW 50001 when absent/soft-deleted.
-- Row-level access: dbo.usp_TodoItem_AssertAccess (ADR-0021) — your own to-dos in projects you can
--   read or outside any project; anyone's to-dos in projects you manage. NOT_FOUND (50001) vs FORBIDDEN_ROW (50003).
-- InMyCalendar (ADR-0086 step 1): the to-do already reaches the actor's calendar, through a live
--   subscription link a calendar app has read (which carries the to-dos they created or are assigned
--   to), or as a file they added after its last change. The drawer then hides "Add to calendar".
-- Entity app.TodoItem (source: tblTodoList (core; alert columns → TodoAlert)). Module: todo-items (#20).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoItem_GetById
    @TodoItemId  INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_TodoItem_AssertAccess
         @TodoItemId = @TodoItemId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer', @Permission = N'todo-items:read';

    DECLARE @Subscribed BIT = CASE WHEN EXISTS (
        SELECT 1 FROM app.CalendarFeedToken f
        WHERE f.UserId = @ActorUserId AND f.RevokedAtUtc IS NULL AND f.LastUsedAtUtc IS NOT NULL)
        THEN 1 ELSE 0 END;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT TodoItemId,
           [ProjectId],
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
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = t.AssigneePersonId) AS AssigneePersonName,
           [EffortHours],
           [Notes],
           [SortKey],
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer,
           CAST(CASE
                    WHEN @Subscribed = 1
                         AND (t.CreatedBy = @ActorUserId
                              OR t.AssigneePersonId IN (SELECT pe.PersonId FROM app.Person pe
                                                        WHERE pe.UserId = @ActorUserId
                                                          AND pe.IsDeleted = 0)) THEN 1
                    WHEN EXISTS (SELECT 1 FROM app.TodoCalendarAdd a
                                 WHERE a.TodoItemId = t.TodoItemId AND a.UserId = @ActorUserId
                                   AND a.AddedAtUtc >= COALESCE(t.UpdatedAtUtc, t.CreatedAtUtc)) THEN 1
                    ELSE 0
                END AS BIT) AS InMyCalendar,
           (SELECT acc.AccessLevel
            FROM dbo.ufn_TodoItem_AccessLevel(@ActorRole, @ActorUserId, t.ProjectId, t.CreatedBy, t.AssigneePersonId) AS acc) AS ActorAccess
    FROM app.TodoItem t
    WHERE t.TodoItemId = @TodoItemId AND t.IsDeleted = 0;
END;
GO
