-- usp_TodoAlert_Create — insert one app.TodoAlert row; audits in-transaction; returns the new row.
-- Entity app.TodoAlert (source: tblTodoList (alert engine columns, 1:1)). Module: database-schema-and-procs (#3).
-- THROW 50001 NOT_FOUND     : @TodoItemId does not exist or is soft-deleted.
-- THROW 50003 FORBIDDEN_ROW : to-do access rule (dbo.usp_TodoItem_AssertAccess, ADR-0021).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_TodoAlert_Create
    @TodoItemId INT,
    @AlertDay DATETIME2 = NULL,
    @AlertTime TIME(0) = NULL,
    @RepeatUnit NVARCHAR(50) = NULL,
    @RepeatInterval INT = NULL,
    @CurrentRepeatInterval INT = NULL,
    @SnoozeCount INT = NULL,
    @LastSnoozeTime DATETIME2 = NULL,
    @MaxSnoozeCount INT = NULL,
    @SnoozeOptions NVARCHAR(255) = NULL,
    @IsDismissed BIT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @TodoItemId IS NULL
        THROW 50004, N'VALIDATION:TodoItemId is required', 1;


    EXEC dbo.usp_TodoItem_AssertAccess
         @TodoItemId = @TodoItemId, @ActorUserId = @ActorUserId, @MinLevel = N'Contributor', @Permission = N'todo-alerts:create';

    BEGIN TRAN;

    DECLARE @LockedTodo INT;
    SELECT @LockedTodo = TodoItemId FROM app.TodoItem WITH (UPDLOCK, HOLDLOCK)
    WHERE TodoItemId = @TodoItemId AND IsDeleted = 0;
    IF @LockedTodo IS NULL
        THROW 50001, N'NOT_FOUND:To-do item not found', 1;

    -- An assignee's alert is their own: without a recipient it would go to the to-do's creator.
    DECLARE @Role NVARCHAR(50), @Recipient INT, @TodoCreator INT;
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @Role OUTPUT;
    SELECT @Recipient = CASE WHEN acc.IsAssigneeOnly = 1 THEN @ActorUserId END,
           @TodoCreator = t.CreatedBy
    FROM app.TodoItem AS t
    CROSS APPLY dbo.ufn_TodoItem_AccessLevel(@Role, @ActorUserId, t.ProjectId, t.CreatedBy, t.AssigneePersonId) AS acc
    WHERE t.TodoItemId = @TodoItemId;

    -- One each: the shared alert is the creator's, whether or not it names them.
    IF EXISTS (SELECT 1 FROM app.TodoAlert WITH (UPDLOCK, HOLDLOCK)
               WHERE TodoItemId = @TodoItemId AND IsDeleted = 0
                 AND ISNULL(RecipientUserId, @TodoCreator) = ISNULL(@Recipient, @TodoCreator))
        THROW 50005, N'DUPLICATE:An alert already exists for this to-do', 1;

    INSERT INTO app.TodoAlert ([TodoItemId], [AlertDay], [AlertTime], [RepeatUnit], [RepeatInterval], [CurrentRepeatInterval], [SnoozeCount], [LastSnoozeTime], [MaxSnoozeCount], [SnoozeOptions], [IsDismissed], RecipientUserId, CreatedBy)
    VALUES (@TodoItemId, @AlertDay, @AlertTime, @RepeatUnit, @RepeatInterval, @CurrentRepeatInterval, @SnoozeCount, @LastSnoozeTime, @MaxSnoozeCount, @SnoozeOptions, @IsDismissed, @Recipient, @ActorUserId);

    DECLARE @Id INT = SCOPE_IDENTITY();

    DECLARE @ProjectId INT, @DisplayName NVARCHAR(255);
    SELECT @ProjectId = ProjectId, @DisplayName = NULLIF(LEFT(LTRIM(RTRIM(TodoItem)), 255), N'')
    FROM app.TodoItem WHERE TodoItemId = @TodoItemId;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Create', N'app.TodoAlert', CAST(@Id AS NVARCHAR(64)), @DisplayName,
            (SELECT TodoAlertId, [TodoItemId], [AlertDay], [AlertTime], [RepeatUnit], [RepeatInterval], [CurrentRepeatInterval], [SnoozeCount], [LastSnoozeTime], [MaxSnoozeCount], [SnoozeOptions], [IsDismissed]
             FROM app.TodoAlert WHERE TodoAlertId = @Id
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT TodoAlertId,
           [TodoItemId],
           [AlertDay],
           [AlertTime],
           [RepeatUnit],
           [RepeatInterval],
           [CurrentRepeatInterval],
           [SnoozeCount],
           [LastSnoozeTime],
           [MaxSnoozeCount],
           [SnoozeOptions],
           [IsDismissed],
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.TodoAlert
    WHERE TodoAlertId = @Id;
END;
GO
