-- usp_CalendarEventLink_List — every event link of one of the actor's connections, for a sync.
-- OverdueDay, and OverdueStart to OverdueEnd when it has a planner slot, say when an open one-off from
-- before @WindowFrom is, if the actor would still be shown it: the sync no longer reads that to-do, but
-- its event has to stay. NULL on every other link.
-- Access: own rows only. THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarEventLink_List
    @ActorUserId          INT,
    @CalendarConnectionId INT,
    @WindowFrom           DATE = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @OwnerId INT = (SELECT UserId FROM app.CalendarConnection WHERE CalendarConnectionId = @CalendarConnectionId);
    IF @OwnerId IS NULL
        THROW 50001, N'NOT_FOUND:Calendar connection not found', 1;
    IF @OwnerId <> @ActorUserId
        THROW 50003, N'FORBIDDEN_ROW:You can only sync your own calendar', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT l.TodoItemId, l.OccursAt, l.ExternalEventId, l.ETag, l.PushedHash,
           o.OverdueDay, o.OverdueStart, o.OverdueEnd
    FROM app.CalendarEventLink AS l
    OUTER APPLY (
        SELECT CAST(COALESCE(t.ScheduledStart, t.DueDate, t.StartDate) AS DATE) AS OverdueDay,
               t.ScheduledStart AS OverdueStart, t.ScheduledEnd AS OverdueEnd
        FROM app.TodoItem AS t
        CROSS APPLY dbo.ufn_TodoItem_AccessLevel(@ActorRole, @ActorUserId, t.ProjectId, t.CreatedBy, t.AssigneePersonId) AS acc
        CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, t.ProjectId, N'todo-items') AS cr
        WHERE l.OccursAt IS NULL
          AND t.TodoItemId = l.TodoItemId
          AND t.IsDeleted = 0
          AND (t.[Status] IS NULL OR t.[Status] NOT IN (N'Completed', N'Cancelled'))
          AND COALESCE(t.ScheduledStart, t.DueDate, t.StartDate) < @WindowFrom
          AND NOT EXISTS (SELECT 1 FROM app.TodoRecurrence AS r WHERE r.TodoItemId = t.TodoItemId)
          AND acc.AccessLevel IS NOT NULL
          AND cr.CanRead = 1
          AND (t.CreatedBy = @ActorUserId
               OR t.AssigneePersonId IN (SELECT pe.PersonId FROM app.Person AS pe
                                         WHERE pe.UserId = @ActorUserId AND pe.IsDeleted = 0))) AS o
    WHERE l.CalendarConnectionId = @CalendarConnectionId;
END;
GO
