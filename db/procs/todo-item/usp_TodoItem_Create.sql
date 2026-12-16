-- usp_TodoItem_Create — insert one app.TodoItem row; row-level auth (project membership);
-- audits in-transaction; returns the new row.
-- THROW 50003 FORBIDDEN_ROW : no Contributor access to @ProjectId, or @DailyActivityId unreadable (ADR-0021).
-- THROW 50004 VALIDATION : DueDate before StartDate; a planner slot (@ScheduledStart/@ScheduledEnd)
--   not both set, ending before it starts or after the next midnight (as CK_TodoItem_Schedule).
-- Dropdown values (ADR-0022): Status, Priority and Type must be live options of their lists (VALIDATION 50004),
--   and are stored as listed.
-- Entity app.TodoItem (source: tblTodoList). Module: database-schema-and-procs (#3).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoItem_Create
    @ProjectId         INT           = NULL,
    @DailyActivityId   INT           = NULL,
    @ProjectOrActivity NVARCHAR(50)  = NULL,
    @TodoItem          NVARCHAR(255) = NULL,
    @StartDate         DATETIME2     = NULL,
    @DueDate           DATETIME2     = NULL,
    @Priority          NVARCHAR(255) = NULL,
    @Status            NVARCHAR(255) = NULL,
    @Assignee          NVARCHAR(255) = NULL,
    @TodoType          NVARCHAR(50)  = NULL,
    @AssigneePersonId  INT           = NULL,
    @EffortHours       DECIMAL(6,2) = NULL,
    @Notes             NVARCHAR(MAX) = NULL,
    @ScheduledStart    DATETIME2(0)  = NULL,
    @ScheduledEnd      DATETIME2(0)  = NULL,
    @ActorUserId       INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    -- Row-level access (ADR-0021): a project to-do needs Contributor there (project-less
    -- to-dos are personal); a linked activity must be readable.
    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'todo-items:create', @AllowProjectless = 1;
    IF @DailyActivityId IS NOT NULL
        EXEC dbo.usp_DailyActivity_AssertAccess
             @DailyActivityId = @DailyActivityId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer', @Permission = N'daily-activities:read';

    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'todo-item.status', @Label = @Status OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'todo-item.priority', @Label = @Priority OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'todo-item.type', @Label = @TodoType OUTPUT;

    IF @DueDate < @StartDate
        THROW 50004, N'VALIDATION:DueDate cannot be before StartDate', 1;
    EXEC dbo.usp_TodoItem_AssertSlot @ScheduledStart = @ScheduledStart, @ScheduledEnd = @ScheduledEnd;

    IF @AssigneePersonId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Person WHERE PersonId = @AssigneePersonId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That person is no longer in the list', 1;

    -- ADR-0089 §2.4: the person and the typed name agree. A name typed over a linked person
    -- unlinks it; a typed name that is exactly one person's links to them; a linked to-do keeps
    -- that person's name as its text, so every screen that shows the name still shows it.
    SET @Assignee = NULLIF(LTRIM(RTRIM(@Assignee)), N'');
    IF @AssigneePersonId IS NOT NULL AND @Assignee IS NOT NULL
       AND @Assignee <> (SELECT DisplayName FROM app.Person WHERE PersonId = @AssigneePersonId)
        SET @AssigneePersonId = NULL;
    IF @AssigneePersonId IS NULL AND @Assignee IS NOT NULL
        SELECT @AssigneePersonId = MIN(PersonId) FROM app.Person
        WHERE IsDeleted = 0 AND IsActive = 1 AND DisplayName = @Assignee
        HAVING COUNT(*) = 1;
    IF @AssigneePersonId IS NOT NULL
        SET @Assignee = (SELECT DisplayName FROM app.Person WHERE PersonId = @AssigneePersonId);

    BEGIN TRAN;

    IF @DailyActivityId IS NOT NULL
       AND EXISTS (SELECT 1 FROM app.TodoItem WITH (UPDLOCK, HOLDLOCK)
                   WHERE DailyActivityId = @DailyActivityId AND IsDeleted = 0)
        THROW 50005, N'DUPLICATE:A to-do item already exists for this activity', 1;

    INSERT INTO app.TodoItem
        ([ProjectId], [DailyActivityId], [ProjectOrActivity], [TodoItem],
         [StartDate], [DueDate], [Priority], [Status], [Assignee], [TodoType], [AssigneePersonId], [EffortHours],
         [Notes], ScheduledStart, ScheduledEnd, CreatedBy)
    VALUES
        (@ProjectId, @DailyActivityId, @ProjectOrActivity, @TodoItem,
         @StartDate, @DueDate, @Priority, @Status, NULLIF(LTRIM(RTRIM(@Assignee)), N''),
         @TodoType, @AssigneePersonId, @EffortHours,
         @Notes, @ScheduledStart, @ScheduledEnd, @ActorUserId);

    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Create', N'app.TodoItem', CAST(@Id AS NVARCHAR(64)),
            NULLIF(LEFT(LTRIM(RTRIM(@TodoItem)), 255), N''),
            (SELECT TodoItemId, [ProjectId], [DailyActivityId], [ProjectOrActivity],
                    [TodoItem], [StartDate], [DueDate], [Priority], [Status], [Assignee], [Notes],
                    [TodoType], [AssigneePersonId], [EffortHours],
                    ScheduledStart, ScheduledEnd
             FROM app.TodoItem WHERE TodoItemId = @Id
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.TodoItem', @EntityId = @Id;

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'todo-item', @EntityId = @Id;

    COMMIT;

    -- The row answers with the two columns a planner block needs beyond the to-do itself: its
    -- project name, and the actor's access to it by the shared to-do rule
    -- (dbo.ufn_TodoItem_AccessLevel), so the planner can keep a block it has just drawn on the
    -- grid until its own list comes back carrying it.
    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT t.TodoItemId,
           t.[ProjectId],
           (SELECT p.ProjectName FROM app.Project p WHERE p.ProjectId = t.ProjectId) AS ProjectName,
           t.[DailyActivityId],
           t.[ProjectOrActivity],
           t.[TodoItem],
           t.[StartDate],
           t.[DueDate],
           t.[Priority],
           t.[Status],
           t.[Assignee],
           t.[TodoType],
           t.[AssigneePersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = t.AssigneePersonId) AS AssigneePersonName,
           t.[EffortHours],
           t.[Notes],
           t.ScheduledStart,
           t.ScheduledEnd,
           t.[SortKey],
           t.CreatedAtUtc,
           t.UpdatedAtUtc,
           CAST(t.RowVer AS BIGINT) AS RowVer,
           acc.AccessLevel AS ActorAccess
    FROM app.TodoItem AS t
    OUTER APPLY dbo.ufn_TodoItem_AccessLevel(@ActorRole, @ActorUserId, t.ProjectId, t.CreatedBy) acc
    WHERE t.TodoItemId = @Id;
END;
GO
