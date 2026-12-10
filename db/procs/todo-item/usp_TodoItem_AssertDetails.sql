-- usp_TodoItem_AssertDetails — checks the prototype Details fields (migration 112) before a to-do
-- is written; shared by usp_TodoItem_Create and usp_TodoItem_Update.
--   * Type is one of the four the drawer offers.
--   * The predecessor is another live to-do the actor can see, and following predecessors from it
--     never comes back to this to-do (no loop). A to-do the actor cannot see gets the same answer
--     as one that does not exist, so an id reveals nothing.
-- THROW 50004 VALIDATION otherwise.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoItem_AssertDetails
    @TodoItemId            INT = NULL,
    @TodoType              NVARCHAR(50) = NULL,
    @PredecessorTodoItemId INT = NULL,
    @ActorUserId           INT
AS
BEGIN
    SET NOCOUNT ON;

    IF @TodoType IS NOT NULL
       AND @TodoType NOT IN (N'Deliverable', N'Milestone', N'Approval', N'Follow-up')
        THROW 50004, N'VALIDATION:Choose a type from the list', 1;

    IF @PredecessorTodoItemId IS NULL RETURN;

    IF @PredecessorTodoItemId = @TodoItemId
        THROW 50004, N'VALIDATION:A to-do cannot depend on itself', 1;

    DECLARE @ProjectId INT, @OwnerUserId INT, @Level NVARCHAR(20), @ActorRole NVARCHAR(50);
    SELECT @ProjectId = ProjectId, @OwnerUserId = CreatedBy
    FROM app.TodoItem
    WHERE TodoItemId = @PredecessorTodoItemId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50004, N'VALIDATION:Choose a to-do you can see as the predecessor', 1;

    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    SELECT @Level = AccessLevel
    FROM dbo.ufn_TodoItem_AccessLevel(@ActorRole, @ActorUserId, @ProjectId, @OwnerUserId);
    IF @Level IS NULL AND @OwnerUserId <> @ActorUserId
        THROW 50004, N'VALIDATION:Choose a to-do you can see as the predecessor', 1;

    IF @TodoItemId IS NOT NULL
    BEGIN
        DECLARE @Loops BIT = 0;
        WITH chain AS (
            SELECT t.TodoItemId, t.PredecessorTodoItemId, 1 AS Depth
            FROM app.TodoItem t
            WHERE t.TodoItemId = @PredecessorTodoItemId
            UNION ALL
            SELECT t.TodoItemId, t.PredecessorTodoItemId, c.Depth + 1
            FROM chain c
            JOIN app.TodoItem t ON t.TodoItemId = c.PredecessorTodoItemId
            WHERE c.Depth < 100
        )
        SELECT @Loops = 1 FROM chain WHERE TodoItemId = @TodoItemId OPTION (MAXRECURSION 100);
        IF @Loops = 1
            THROW 50004, N'VALIDATION:That predecessor already depends on this to-do', 1;
    END;
END;
GO
