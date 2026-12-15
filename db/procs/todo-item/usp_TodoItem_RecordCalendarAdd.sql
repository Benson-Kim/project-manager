-- usp_TodoItem_RecordCalendarAdd — notes that the actor downloaded one to-do as a calendar file
-- (ADR-0086 step 1), so usp_TodoItem_GetById can tell the drawer it is already in their calendar
-- until the to-do next changes. Adding it again moves the time on.
-- Row-level access: dbo.usp_TodoItem_AssertAccess (ADR-0021), as reading the to-do.
-- Entity app.TodoCalendarAdd (migration 125). Module: todo-items.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoItem_RecordCalendarAdd
    @TodoItemId  INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_TodoItem_AssertAccess
         @TodoItemId = @TodoItemId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer', @Permission = N'todo-items:read';

    UPDATE app.TodoCalendarAdd
    SET AddedAtUtc = SYSUTCDATETIME()
    WHERE TodoItemId = @TodoItemId AND UserId = @ActorUserId;

    IF @@ROWCOUNT = 0
        INSERT INTO app.TodoCalendarAdd (TodoItemId, UserId)
        VALUES (@TodoItemId, @ActorUserId);
END;
GO
