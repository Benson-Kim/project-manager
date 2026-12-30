-- usp_Todo_BuildFromDailyActivity — create a TodoItem derived from an existing DailyActivity row
-- (req 13.1 "built from daily activity list").
-- Copies Task → TodoItem, RequestDate → StartDate, preserves ProjectId and DailyActivityId FK.
-- Status defaults to 'Not Started'; Priority and DueDate are left NULL.
-- THROW 50001 NOT_FOUND     : DailyActivity does not exist or is soft-deleted.
-- THROW 50003 FORBIDDEN_ROW : no Contributor access to the activity's project (ADR-0021).
-- THROW 50005 DUPLICATE     : a non-deleted TodoItem already links to this DailyActivityId.
-- Audits the creation in-transaction.  Module: todo-alerts (#20).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Todo_BuildFromDailyActivity
    @DailyActivityId INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    -- Row-level access (ADR-0021): building a to-do from an activity needs Contributor on the
    -- activity's project (or the project-less shared space).
    EXEC dbo.usp_DailyActivity_AssertAccess
         @DailyActivityId = @DailyActivityId, @ActorUserId = @ActorUserId, @MinLevel = N'Contributor', @Permission = N'todo-items:create';

    DECLARE @ProjectId    INT;
    DECLARE @Task         NVARCHAR(MAX);
    DECLARE @RequestDate  DATETIME2;

    BEGIN TRAN;

    SELECT @ProjectId   = ProjectId,
           @Task        = [Task],
           @RequestDate = RequestDate
    FROM app.DailyActivity WITH (UPDLOCK, HOLDLOCK)
    WHERE DailyActivityId = @DailyActivityId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:DailyActivity not found', 1;

    -- Prevent duplicate TodoItems linked to the same DailyActivity.
    IF EXISTS (
        SELECT 1 FROM app.TodoItem WITH (UPDLOCK, HOLDLOCK)
        WHERE DailyActivityId = @DailyActivityId AND IsDeleted = 0
    )
        THROW 50005, N'DUPLICATE:A to-do item already exists for this activity', 1;

    DECLARE @HolderId INT, @Holder NVARCHAR(255);
    SELECT @HolderId = PersonId, @Holder = DisplayName
    FROM dbo.ufn_TodoItem_SourcePerson(N'app.DailyActivity', @DailyActivityId);

    INSERT INTO app.TodoItem
        ([ProjectId], [DailyActivityId], [ProjectOrActivity], [TodoItem], [StartDate], [Status],
         AssigneePersonId, [Assignee], CreatedBy)
    VALUES
        (@ProjectId, @DailyActivityId, N'Daily Activity',
         ISNULL(NULLIF(LEFT(LTRIM(RTRIM(@Task)), 255), N''), N'(no task)'),
         @RequestDate, N'Not Started', @HolderId, @Holder, @ActorUserId);

    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'BuildFromDailyActivity', N'app.TodoItem', CAST(@Id AS NVARCHAR(64)),
            ISNULL(NULLIF(LTRIM(RTRIM(LEFT(@Task, 255))), N''), N'(no task)'),
            (SELECT TodoItemId, [ProjectId], [DailyActivityId], [TodoItem], [Status], AssigneePersonId
             FROM app.TodoItem WHERE TodoItemId = @Id
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'todo-item', @EntityId = @Id;
    EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.TodoItem', @EntityId = @Id;

    COMMIT;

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
           [Notes],
           [SortKey],
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.TodoItem
    WHERE TodoItemId = @Id;
END;
GO
