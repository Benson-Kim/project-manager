-- Reliability indexes: filtered unique index on DailyActivity-linked to-dos and
-- missing leading-key lookup indexes for foreign keys and option references.
USE ProjectManager;
GO

SET ANSI_NULLS ON;
GO
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UQ_TodoItem_DailyActivity' AND object_id = OBJECT_ID(N'app.TodoItem'))
BEGIN
    SET XACT_ABORT ON;
    BEGIN TRAN;

    -- Deduplicate any active TodoItems created by the pre-fix BuildFromDailyActivity race:
    -- keep the lowest active TodoItemId per DailyActivityId, soft-delete extras, and audit.
    DECLARE @Now DATETIME2 = SYSUTCDATETIME();
    DECLARE @DupTodo TABLE (
        TodoItemId  INT           NOT NULL PRIMARY KEY,
        ProjectId   INT           NULL,
        DisplayName NVARCHAR(255) NULL,
        BeforeJson  NVARCHAR(MAX) NOT NULL
    );

    ;WITH ranked AS (
        SELECT t.TodoItemId,
               t.ProjectId,
               t.DailyActivityId,
               t.ProjectOrActivity,
               t.TodoItem,
               t.StartDate,
               t.DueDate,
               t.Priority,
               t.[Status],
               t.Assignee,
               t.Notes,
               ROW_NUMBER() OVER (PARTITION BY t.DailyActivityId ORDER BY t.TodoItemId ASC) AS Rn
        FROM app.TodoItem AS t WITH (UPDLOCK, HOLDLOCK)
        WHERE t.DailyActivityId IS NOT NULL
          AND t.IsDeleted = 0
    )
    INSERT INTO @DupTodo (TodoItemId, ProjectId, DisplayName, BeforeJson)
    SELECT r.TodoItemId,
           r.ProjectId,
           NULLIF(LEFT(LTRIM(RTRIM(r.TodoItem)), 255), N''),
           (SELECT r.TodoItemId, r.ProjectId, r.DailyActivityId, r.ProjectOrActivity, r.TodoItem,
                   r.StartDate, r.DueDate, r.Priority, r.[Status], r.Assignee, r.Notes
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM ranked AS r
    WHERE r.Rn > 1;

    IF EXISTS (SELECT 1 FROM @DupTodo)
    BEGIN
        UPDATE t
        SET IsDeleted    = 1,
            DeletedAtUtc = @Now,
            DeletedBy    = NULL
        FROM app.TodoItem AS t
        JOIN @DupTodo AS d ON d.TodoItemId = t.TodoItemId
        WHERE t.IsDeleted = 0;

        UPDATE a
        SET IsDeleted    = 1,
            DeletedAtUtc = @Now,
            DeletedBy    = NULL
        FROM app.Assignment AS a
        JOIN @DupTodo AS d ON a.EntityName = N'app.TodoItem' AND a.EntityId = d.TodoItemId
        WHERE a.IsDeleted = 0;

        IF OBJECT_ID(N'app.SearchDocument', N'U') IS NOT NULL
            DELETE sd
            FROM app.SearchDocument AS sd
            JOIN @DupTodo AS d ON sd.EntityName = N'todo-item' AND sd.EntityId = d.TodoItemId;

        INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
        SELECT NULL, d.ProjectId, N'Delete', N'app.TodoItem', CAST(d.TodoItemId AS NVARCHAR(64)),
               d.DisplayName, d.BeforeJson, N'{"IsDeleted":1,"reason":"deduplicate_daily_activity"}'
        FROM @DupTodo AS d;
    END;

    CREATE UNIQUE NONCLUSTERED INDEX UQ_TodoItem_DailyActivity
        ON app.TodoItem ([DailyActivityId])
        WHERE [DailyActivityId] IS NOT NULL AND IsDeleted = 0;

    COMMIT;
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_RequirementCell_OptionId' AND object_id = OBJECT_ID(N'app.RequirementCell'))
    CREATE NONCLUSTERED INDEX IX_RequirementCell_OptionId
        ON app.RequirementCell (OptionId)
        WHERE OptionId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DailyActivityCell_OptionId' AND object_id = OBJECT_ID(N'app.DailyActivityCell'))
    CREATE NONCLUSTERED INDEX IX_DailyActivityCell_OptionId
        ON app.DailyActivityCell (OptionId)
        WHERE OptionId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_TodoItemCell_OptionId' AND object_id = OBJECT_ID(N'app.TodoItemCell'))
    CREATE NONCLUSTERED INDEX IX_TodoItemCell_OptionId
        ON app.TodoItemCell (OptionId)
        WHERE OptionId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_SupplierCell_OptionId' AND object_id = OBJECT_ID(N'app.SupplierCell'))
    CREATE NONCLUSTERED INDEX IX_SupplierCell_OptionId
        ON app.SupplierCell (OptionId)
        WHERE OptionId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_KeywordCell_OptionId' AND object_id = OBJECT_ID(N'app.KeywordCell'))
    CREATE NONCLUSTERED INDEX IX_KeywordCell_OptionId
        ON app.KeywordCell (OptionId)
        WHERE OptionId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_BoardCard_KeyDeliverable' AND object_id = OBJECT_ID(N'app.BoardCard'))
    CREATE NONCLUSTERED INDEX IX_BoardCard_KeyDeliverable
        ON app.BoardCard (KeyDeliverableId, IsDeleted)
        WHERE KeyDeliverableId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Decision_SupersededBy' AND object_id = OBJECT_ID(N'app.Decision'))
    CREATE NONCLUSTERED INDEX IX_Decision_SupersededBy
        ON app.Decision (ProjectId, SupersededByDecisionId)
        WHERE SupersededByDecisionId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Decision_SupersededById' AND object_id = OBJECT_ID(N'app.Decision'))
    CREATE NONCLUSTERED INDEX IX_Decision_SupersededById
        ON app.Decision (SupersededByDecisionId)
        WHERE SupersededByDecisionId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Decision_OwnerStakeholder' AND object_id = OBJECT_ID(N'app.Decision'))
    CREATE NONCLUSTERED INDEX IX_Decision_OwnerStakeholder
        ON app.Decision (OwnerStakeholderId)
        WHERE OwnerStakeholderId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_DecisionStakeholder_Stakeholder' AND object_id = OBJECT_ID(N'app.DecisionStakeholder'))
    CREATE NONCLUSTERED INDEX IX_DecisionStakeholder_Stakeholder
        ON app.DecisionStakeholder (StakeholderId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ResponsibilityAssignment_Decision' AND object_id = OBJECT_ID(N'app.ResponsibilityAssignment'))
    CREATE NONCLUSTERED INDEX IX_ResponsibilityAssignment_Decision
        ON app.ResponsibilityAssignment (DecisionId)
        WHERE DecisionId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ResponsibilityAssignment_KeyDeliverable' AND object_id = OBJECT_ID(N'app.ResponsibilityAssignment'))
    CREATE NONCLUSTERED INDEX IX_ResponsibilityAssignment_KeyDeliverable
        ON app.ResponsibilityAssignment (KeyDeliverableId)
        WHERE KeyDeliverableId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ResponsibilityAssignment_Stakeholder' AND object_id = OBJECT_ID(N'app.ResponsibilityAssignment'))
    CREATE NONCLUSTERED INDEX IX_ResponsibilityAssignment_Stakeholder
        ON app.ResponsibilityAssignment (StakeholderId);
GO

-- Cross-worker lease and paging cursor for Web Push alert dispatch (AUD-REL-H3).
IF OBJECT_ID(N'app.PushDispatchLease', N'U') IS NULL
BEGIN
    CREATE TABLE app.PushDispatchLease (
        LeaseName                NVARCHAR(64)     NOT NULL CONSTRAINT PK_PushDispatchLease PRIMARY KEY,
        HolderToken              UNIQUEIDENTIFIER NULL,
        ExpiresAtUtc             DATETIME2        NULL,
        AfterTodoAlertId         INT              NULL,
        AfterAlertSubscriptionId INT              NULL,
        UpdatedAtUtc             DATETIME2        NOT NULL CONSTRAINT DF_PushDispatchLease_UpdatedAtUtc DEFAULT SYSUTCDATETIME()
    );
END;
GO
