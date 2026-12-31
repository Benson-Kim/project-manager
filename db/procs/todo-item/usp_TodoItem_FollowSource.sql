-- internal.usp_TodoItem_FollowSource — after a source record's assignee changes, moves its
-- unfinished to-dos with it: those still with the previous person, or with nobody. A to-do given to
-- someone else stays. A deleted source changes nothing. Runs inside the source's save.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_TodoItem_FollowSource
    @ActorUserId      INT,
    @EntityName       NVARCHAR(100),
    @EntityId         INT,
    @PreviousPersonId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Live BIT = 0, @PersonId INT, @Name NVARCHAR(255);
    SELECT @Live = 1, @PersonId = PersonId, @Name = DisplayName
    FROM dbo.ufn_TodoItem_SourcePerson(@EntityName, @EntityId);
    IF @Live = 0 OR EXISTS (SELECT @PersonId INTERSECT SELECT @PreviousPersonId)
        RETURN;

    DECLARE @Moved TABLE (TodoItemId INT NOT NULL PRIMARY KEY, BeforeJson NVARCHAR(MAX) NOT NULL);
    INSERT INTO @Moved (TodoItemId, BeforeJson)
    SELECT t.TodoItemId,
           (SELECT t.TodoItemId, t.AssigneePersonId, t.[Assignee]
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES)
    FROM app.TodoItem AS t WITH (UPDLOCK)
    WHERE t.TodoItemId IN (
              SELECT TodoItemId FROM app.ChecklistItem
              WHERE @EntityName = N'app.ChecklistItem' AND ChecklistItemId = @EntityId
              UNION
              SELECT TodoItemId FROM app.ChecklistCell
              WHERE @EntityName = N'app.ChecklistItem' AND ChecklistItemId = @EntityId
              UNION
              SELECT TodoItemId FROM app.TodoItem
              WHERE @EntityName = N'app.BoardCard' AND BoardCardId = @EntityId
              UNION
              SELECT TodoItemId FROM app.TodoItem
              WHERE @EntityName = N'app.DailyActivity' AND DailyActivityId = @EntityId)
      AND t.IsDeleted = 0
      AND (t.[Status] IS NULL OR t.[Status] NOT IN (N'Completed', N'Cancelled'))
      AND (t.AssigneePersonId = @PreviousPersonId
           OR (t.AssigneePersonId IS NULL AND NULLIF(LTRIM(RTRIM(t.[Assignee])), N'') IS NULL))
      AND EXISTS (SELECT t.AssigneePersonId EXCEPT SELECT @PersonId);

    UPDATE t
    SET AssigneePersonId = @PersonId, [Assignee] = @Name,
        UpdatedAtUtc = SYSUTCDATETIME(), UpdatedBy = @ActorUserId
    FROM app.TodoItem AS t
    JOIN @Moved AS m ON m.TodoItemId = t.TodoItemId;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    SELECT @ActorUserId, t.ProjectId, N'FollowAssignee', N'app.TodoItem', CAST(t.TodoItemId AS NVARCHAR(64)),
           NULLIF(LEFT(LTRIM(RTRIM(t.TodoItem)), 255), N''), m.BeforeJson,
           (SELECT t.TodoItemId, t.AssigneePersonId, t.[Assignee]
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES)
    FROM app.TodoItem AS t
    JOIN @Moved AS m ON m.TodoItemId = t.TodoItemId;

    DECLARE @Id INT = (SELECT MIN(TodoItemId) FROM @Moved);
    WHILE @Id IS NOT NULL
    BEGIN
        EXEC internal.usp_SearchDocument_Sync @EntityName = N'todo-item', @EntityId = @Id;
        EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.TodoItem', @EntityId = @Id;
        SET @Id = (SELECT MIN(TodoItemId) FROM @Moved WHERE TodoItemId > @Id);
    END;
END;
GO
