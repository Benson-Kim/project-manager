-- Reliability indexes: missing leading-key lookup indexes for foreign keys and option
-- references, plus the cross-worker Web Push dispatch lease table.
USE ProjectManager;
GO

SET ANSI_NULLS ON;
GO
SET QUOTED_IDENTIFIER ON;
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
