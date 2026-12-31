-- usp_Todo_FollowBoardCards — keep a board's card to-dos in step with their cards.
-- A live to-do whose card is deleted is soft-deleted with it (the card's to-do goes with the
--   card), so its alerts leave every read (dbo.usp_Todo_GetDueAlerts filters t.IsDeleted = 0).
-- A live to-do whose card is live takes the board's project, NULL when the board is unlinked.
-- Internal: called by dbo.usp_Board_SetProject and dbo.usp_BoardCard_Delete inside their
--   transaction, after they lock the board and assert access, so it asserts nothing itself.
-- Each to-do changed has its assignment rows brought in line, so a retired one's hours leave the
--   workload and a moved one's hours follow it.
-- Audits one row per to-do changed.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Todo_FollowBoardCards
    @BoardId     INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @ProjectId INT = (SELECT ProjectId FROM app.Board WHERE BoardId = @BoardId);

    DECLARE @Changed TABLE (
        TodoItemId  INT NOT NULL PRIMARY KEY,
        ProjectId   INT NULL,
        DisplayName NVARCHAR(255) NULL,
        Retire      BIT NOT NULL,
        BeforeJson  NVARCHAR(MAX) NOT NULL
    );

    INSERT INTO @Changed (TodoItemId, ProjectId, DisplayName, Retire, BeforeJson)
    SELECT t.TodoItemId,
           CASE WHEN c.IsDeleted = 1 THEN COALESCE(@ProjectId, t.ProjectId) ELSE @ProjectId END,
           NULLIF(LEFT(LTRIM(RTRIM(t.TodoItem)), 255), N''),
           c.IsDeleted,
           (SELECT t.TodoItemId, t.ProjectId, t.BoardCardId, t.TodoItem, t.DueDate, t.Status
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES)
    FROM app.TodoItem t
    JOIN app.BoardCard c ON c.BoardCardId = t.BoardCardId
    WHERE c.BoardId = @BoardId AND t.IsDeleted = 0
      AND (c.IsDeleted = 1 OR EXISTS (SELECT t.ProjectId EXCEPT SELECT @ProjectId));

    IF NOT EXISTS (SELECT 1 FROM @Changed)
        RETURN;

    UPDATE t SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    FROM app.TodoItem t
    JOIN @Changed x ON x.TodoItemId = t.TodoItemId AND x.Retire = 1;

    -- Remove custom column cells scoped to the old project/shared space before ProjectKey updates.
    DELETE c
    FROM app.TodoItemCell c
    JOIN @Changed x ON x.TodoItemId = c.TodoItemId AND x.Retire = 0
    JOIN app.Board b ON b.BoardId = @BoardId
    WHERE ISNULL(c.ProjectId, 0) <> ISNULL(b.ProjectId, 0);

    UPDATE t SET
        ProjectId    = @ProjectId,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    FROM app.TodoItem t
    JOIN @Changed x ON x.TodoItemId = t.TodoItemId AND x.Retire = 0;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    SELECT @ActorUserId,
           x.ProjectId,
           CASE WHEN x.Retire = 1 THEN N'Delete' ELSE N'FollowBoard' END,
           N'app.TodoItem',
           CAST(x.TodoItemId AS NVARCHAR(64)),
           x.DisplayName,
           x.BeforeJson,
           CASE WHEN x.Retire = 0 THEN
               (SELECT t.TodoItemId, t.ProjectId, t.BoardCardId, t.TodoItem, t.DueDate, t.Status
                FROM app.TodoItem t WHERE t.TodoItemId = x.TodoItemId
                FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES)
           END
    FROM @Changed x;

    DECLARE @SyncId INT = (SELECT MIN(TodoItemId) FROM @Changed);
    WHILE @SyncId IS NOT NULL
    BEGIN
        EXEC internal.usp_SearchDocument_Sync @EntityName = N'todo-item', @EntityId = @SyncId;
        EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.TodoItem', @EntityId = @SyncId;
        SET @SyncId = (SELECT MIN(TodoItemId) FROM @Changed WHERE TodoItemId > @SyncId);
    END;
END;
GO
