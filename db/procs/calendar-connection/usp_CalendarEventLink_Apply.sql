-- usp_CalendarEventLink_Apply — record what one sync did to the actor's app calendar, in one go.
-- @Changes is a JSON array of { todoItemId, occursAt (yyyy-mm-ddThh:mm:ss or null), externalEventId,
-- etag, pushedHash, remove }. A removed entry drops the link of that to-do occurrence; any other entry
-- adds or replaces it. A to-do that does not exist rejects the whole batch, and so does a link to a
-- to-do the sync would not show the actor: deleted, unreadable, or one they neither created nor are
-- assigned to (the @OnlyMine rule of usp_Todo_ListCalendar).
-- @CalendarId is the app calendar the events are in. The batch is refused when the connection has
-- another one by now. One disconnected meanwhile still takes it: its calendar is the same, and a
-- link not kept would leave an event nothing can reach.
-- Access: own rows only. THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW, 50004 VALIDATION, 50002 CONFLICT.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarEventLink_Apply
    @ActorUserId          INT,
    @CalendarConnectionId INT,
    @Changes              NVARCHAR(MAX),
    @CalendarId           NVARCHAR(1024)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @Changes IS NULL OR ISJSON(@Changes) <> 1
        THROW 50004, N'VALIDATION:Calendar changes are not valid', 1;

    DECLARE @Rows TABLE (
        TodoItemId INT NOT NULL, OccursAt DATETIME2(0) NULL, ExternalEventId NVARCHAR(400) NULL,
        ETag NVARCHAR(256) NULL, PushedHash CHAR(64) NULL, Remove BIT NOT NULL);

    INSERT INTO @Rows (TodoItemId, OccursAt, ExternalEventId, ETag, PushedHash, Remove)
    SELECT j.TodoItemId, j.OccursAt, j.ExternalEventId, j.ETag, j.PushedHash, COALESCE(j.Remove, 0)
    FROM OPENJSON(@Changes) WITH (
        TodoItemId INT '$.todoItemId', OccursAt DATETIME2(0) '$.occursAt', ExternalEventId NVARCHAR(400) '$.externalEventId',
        ETag NVARCHAR(256) '$.etag', PushedHash CHAR(64) '$.pushedHash', Remove BIT '$.remove') AS j;

    IF EXISTS (SELECT 1 FROM @Rows WHERE TodoItemId IS NULL
               OR (Remove = 0 AND (ExternalEventId IS NULL OR PushedHash IS NULL OR LEN(PushedHash) <> 64)))
        THROW 50004, N'VALIDATION:Calendar changes are not valid', 1;
    IF EXISTS (SELECT 1 FROM @Rows r WHERE NOT EXISTS (SELECT 1 FROM app.TodoItem t WHERE t.TodoItemId = r.TodoItemId))
        THROW 50004, N'VALIDATION:A to-do in the calendar changes does not exist', 1;

    BEGIN TRAN;

    DECLARE @OwnerId INT, @StoredCalendarId NVARCHAR(1024);
    SELECT @OwnerId = UserId, @StoredCalendarId = CalendarId
    FROM app.CalendarConnection WITH (UPDLOCK, HOLDLOCK)
    WHERE CalendarConnectionId = @CalendarConnectionId;
    IF @OwnerId IS NULL
        THROW 50001, N'NOT_FOUND:Calendar connection not found', 1;
    IF @OwnerId <> @ActorUserId
        THROW 50003, N'FORBIDDEN_ROW:You can only sync your own calendar', 1;
    IF @StoredCalendarId IS NULL OR @CalendarId IS NULL OR @StoredCalendarId <> @CalendarId
        THROW 50002, N'CONFLICT:The calendar was changed while it was being synced', 1;

    IF EXISTS (SELECT 1 FROM @Rows r WHERE r.Remove = 0)
    BEGIN
        DECLARE @ActorRole NVARCHAR(50);
        EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

        IF EXISTS (
            SELECT 1
            FROM @Rows AS r
            WHERE r.Remove = 0
              AND NOT EXISTS (
                  SELECT 1
                  FROM app.TodoItem AS t
                  CROSS APPLY dbo.ufn_TodoItem_AccessLevel(@ActorRole, @ActorUserId, t.ProjectId, t.CreatedBy, t.AssigneePersonId) AS acc
                  CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, t.ProjectId, N'todo-items') AS cr
                  WHERE t.TodoItemId = r.TodoItemId
                    AND t.IsDeleted = 0
                    AND acc.AccessLevel IS NOT NULL
                    AND cr.CanRead = 1
                    AND (t.CreatedBy = @ActorUserId
                         OR t.AssigneePersonId IN (SELECT pe.PersonId FROM app.Person AS pe
                                                   WHERE pe.UserId = @ActorUserId AND pe.IsDeleted = 0))))
            THROW 50003, N'FORBIDDEN_ROW:You can only sync your own to-dos', 1;
    END;

    DELETE l
    FROM app.CalendarEventLink AS l
    JOIN @Rows AS r ON r.TodoItemId = l.TodoItemId
        AND (r.OccursAt = l.OccursAt OR (r.OccursAt IS NULL AND l.OccursAt IS NULL))
    WHERE l.CalendarConnectionId = @CalendarConnectionId;

    INSERT INTO app.CalendarEventLink (CalendarConnectionId, TodoItemId, OccursAt, ExternalEventId, ETag, PushedHash)
    SELECT @CalendarConnectionId, r.TodoItemId, r.OccursAt, r.ExternalEventId, r.ETag, r.PushedHash
    FROM @Rows AS r
    WHERE r.Remove = 0;

    COMMIT;
END;
GO
