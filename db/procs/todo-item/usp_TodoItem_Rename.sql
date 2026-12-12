-- usp_TodoItem_Rename — renames a to-do. Only the title changes: its planner slot, its dates and
--   every other field stay as they are. Audits in-transaction; returns the title and the new RowVer.
-- THROW 50001 NOT_FOUND  : row does not exist or is soft-deleted.
-- THROW 50002 CONFLICT   : RowVer mismatch (atomic via the WHERE clause).
-- THROW 50003 FORBIDDEN_ROW : to-do access rule at Contributor (dbo.usp_TodoItem_AssertAccess, ADR-0021).
-- THROW 50004 VALIDATION : the title is blank.
-- Module: todo-items.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoItem_Rename
    @TodoItemId  INT,
    @TodoItem    NVARCHAR(255),
    @RowVer      BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_TodoItem_AssertAccess
         @TodoItemId = @TodoItemId, @ActorUserId = @ActorUserId, @MinLevel = N'Contributor', @Permission = N'todo-items:update';

    SET @TodoItem = NULLIF(TRIM(@TodoItem), N'');
    IF @TodoItem IS NULL
        THROW 50004, N'VALIDATION:TodoItem is required', 1;

    DECLARE @ProjectId INT = (SELECT ProjectId FROM app.TodoItem WHERE TodoItemId = @TodoItemId AND IsDeleted = 0);

    BEGIN TRAN;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT TodoItemId, TodoItem
         FROM app.TodoItem WHERE TodoItemId = @TodoItemId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);

    UPDATE app.TodoItem SET
        TodoItem     = @TodoItem,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE TodoItemId = @TodoItemId
      AND IsDeleted  = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.TodoItem WHERE TodoItemId = @TodoItemId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:TodoItem not found', 1;
        THROW 50002, N'CONFLICT:TodoItem was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Update', N'app.TodoItem', CAST(@TodoItemId AS NVARCHAR(64)), LEFT(@TodoItem, 255), @Before,
            (SELECT TodoItemId, TodoItem
             FROM app.TodoItem WHERE TodoItemId = @TodoItemId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.TodoItem', @EntityId = @TodoItemId;

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'todo-item', @EntityId = @TodoItemId;

    COMMIT;

    SELECT TodoItemId, TodoItem, CAST(RowVer AS BIGINT) AS RowVer
    FROM app.TodoItem
    WHERE TodoItemId = @TodoItemId;
END;
GO
