-- 131_pmo_schedule_calendar_baselines.sql — schedule truth for the work breakdown:
--   1. app.KeyDeliverable gains PercentComplete (an item's own stated progress, 0 to 100; on an
--      item with sub-items it holds the rolled-up value usp_KeyDeliverable_RollUp keeps) and
--      PlannedHours (the effort planned for an item without sub-items).
--   2. app.Project gains ProgressRollupMode ('Duration' | 'Effort' | 'Budget' | 'Equal'): how a
--      parent weighs its sub-items' progress; WorkingDaysMode ('Calendar' | 'MonFri' | 'SunThu'):
--      whether the schedule counts every day or only working days; and WorkweekMask: the working
--      week as bits, bit n = weekday n with Sunday = 0 (62 = Monday to Friday). 'Calendar', the
--      default, counts every day, so every existing project schedules exactly as it did before.
--   3. app.ProjectBaseline: a named snapshot of a project's plan and its authorised budget.
--   4. app.KeyDeliverableBaseline: one row per live deliverable at capture time. PlannedHours and
--      PlannedBudget are an item's own, and NULL on an item with sub-items (IsSummary = 1), so a
--      sum over a baseline's rows never counts the same money or effort twice.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

-- ---------------------------------------------------------------------------
-- 1. app.KeyDeliverable progress and effort
-- ---------------------------------------------------------------------------
IF COL_LENGTH(N'app.KeyDeliverable', N'PercentComplete') IS NULL
BEGIN
    ALTER TABLE app.KeyDeliverable
        ADD PercentComplete DECIMAL(5, 2) NULL;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_KeyDeliverable_PercentComplete'
      AND parent_object_id = OBJECT_ID(N'app.KeyDeliverable')
)
BEGIN
    ALTER TABLE app.KeyDeliverable WITH CHECK
        ADD CONSTRAINT CK_KeyDeliverable_PercentComplete
            CHECK (PercentComplete IS NULL OR PercentComplete BETWEEN 0 AND 100);
END;
GO

IF COL_LENGTH(N'app.KeyDeliverable', N'PlannedHours') IS NULL
BEGIN
    ALTER TABLE app.KeyDeliverable
        ADD PlannedHours DECIMAL(9, 2) NULL;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_KeyDeliverable_PlannedHours'
      AND parent_object_id = OBJECT_ID(N'app.KeyDeliverable')
)
BEGIN
    ALTER TABLE app.KeyDeliverable WITH CHECK
        ADD CONSTRAINT CK_KeyDeliverable_PlannedHours
            CHECK (PlannedHours IS NULL OR PlannedHours >= 0);
END;
GO

-- ---------------------------------------------------------------------------
-- 2. app.Project progress weighting and working calendar
-- ---------------------------------------------------------------------------
IF COL_LENGTH(N'app.Project', N'ProgressRollupMode') IS NULL
BEGIN
    ALTER TABLE app.Project
        ADD ProgressRollupMode VARCHAR(12) NOT NULL
            CONSTRAINT DF_Project_ProgressRollupMode DEFAULT 'Duration';
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_Project_ProgressRollupMode'
      AND parent_object_id = OBJECT_ID(N'app.Project')
)
BEGIN
    ALTER TABLE app.Project WITH CHECK
        ADD CONSTRAINT CK_Project_ProgressRollupMode
            CHECK (ProgressRollupMode IN ('Duration', 'Effort', 'Budget', 'Equal'));
END;
GO

IF COL_LENGTH(N'app.Project', N'WorkingDaysMode') IS NULL
BEGIN
    ALTER TABLE app.Project
        ADD WorkingDaysMode VARCHAR(12) NOT NULL
            CONSTRAINT DF_Project_WorkingDaysMode DEFAULT 'Calendar';
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_Project_WorkingDaysMode'
      AND parent_object_id = OBJECT_ID(N'app.Project')
)
BEGIN
    ALTER TABLE app.Project WITH CHECK
        ADD CONSTRAINT CK_Project_WorkingDaysMode
            CHECK (WorkingDaysMode IN ('Calendar', 'MonFri', 'SunThu'));
END;
GO

IF COL_LENGTH(N'app.Project', N'WorkweekMask') IS NULL
BEGIN
    ALTER TABLE app.Project
        ADD WorkweekMask TINYINT NOT NULL
            CONSTRAINT DF_Project_WorkweekMask DEFAULT 62;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_Project_WorkweekMask'
      AND parent_object_id = OBJECT_ID(N'app.Project')
)
BEGIN
    ALTER TABLE app.Project WITH CHECK
        ADD CONSTRAINT CK_Project_WorkweekMask
            CHECK (WorkweekMask BETWEEN 1 AND 127);
END;
GO

-- ---------------------------------------------------------------------------
-- 3. app.ProjectBaseline
-- ---------------------------------------------------------------------------
IF OBJECT_ID(N'app.ProjectBaseline', N'U') IS NULL
BEGIN
    CREATE TABLE app.ProjectBaseline (
        ProjectBaselineId         INT            IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_ProjectBaseline PRIMARY KEY,
        ProjectId                 INT            NOT NULL
            CONSTRAINT FK_ProjectBaseline_Project REFERENCES app.Project (ProjectId),
        Name                      NVARCHAR(200)  NOT NULL,
        CapturedAtUtc             DATETIME2      NOT NULL
            CONSTRAINT DF_ProjectBaseline_CapturedAtUtc DEFAULT SYSUTCDATETIME(),
        CapturedBy                INT            NOT NULL
            CONSTRAINT FK_ProjectBaseline_CapturedBy REFERENCES auth.[User] (UserId),
        AuthorisedFinancialBudget DECIMAL(18, 2) NULL,
        IsDeleted                 BIT            NOT NULL
            CONSTRAINT DF_ProjectBaseline_IsDeleted DEFAULT 0,
        DeletedAtUtc              DATETIME2      NULL,
        DeletedBy                 INT            NULL
            CONSTRAINT FK_ProjectBaseline_DeletedBy REFERENCES auth.[User] (UserId),
        RowVer                    ROWVERSION     NOT NULL,
        CONSTRAINT CK_ProjectBaseline_Name CHECK (LEN(LTRIM(RTRIM(Name))) > 0),
        CONSTRAINT CK_ProjectBaseline_Deleted CHECK (IsDeleted = 1 OR DeletedAtUtc IS NULL)
    );
END;
GO

-- The picker lists a project's live baselines newest first; the earned value reads the latest.
IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_ProjectBaseline_Project' AND object_id = OBJECT_ID(N'app.ProjectBaseline')
)
    CREATE INDEX IX_ProjectBaseline_Project
        ON app.ProjectBaseline (ProjectId, CapturedAtUtc DESC)
        INCLUDE (Name, AuthorisedFinancialBudget)
        WHERE IsDeleted = 0;
GO

-- ---------------------------------------------------------------------------
-- 4. app.KeyDeliverableBaseline
-- ---------------------------------------------------------------------------
IF OBJECT_ID(N'app.KeyDeliverableBaseline', N'U') IS NULL
BEGIN
    CREATE TABLE app.KeyDeliverableBaseline (
        ProjectBaselineId INT            NOT NULL
            CONSTRAINT FK_KeyDeliverableBaseline_Baseline
                REFERENCES app.ProjectBaseline (ProjectBaselineId),
        KeyDeliverableId  INT            NOT NULL
            CONSTRAINT FK_KeyDeliverableBaseline_KeyDeliverable
                REFERENCES app.KeyDeliverable (KeyDeliverableId),
        PlannedStart      DATETIME2      NULL,
        PlannedEnd        DATETIME2      NULL,
        PlannedHours      DECIMAL(9, 2)  NULL,
        PlannedBudget     DECIMAL(19, 2) NULL,
        IsMilestone       BIT            NOT NULL
            CONSTRAINT DF_KeyDeliverableBaseline_IsMilestone DEFAULT 0,
        IsSummary         BIT            NOT NULL
            CONSTRAINT DF_KeyDeliverableBaseline_IsSummary DEFAULT 0,
        PercentComplete   DECIMAL(5, 2)  NULL
            CONSTRAINT CK_KeyDeliverableBaseline_PercentComplete
                CHECK (PercentComplete IS NULL OR PercentComplete BETWEEN 0 AND 100),
        CONSTRAINT PK_KeyDeliverableBaseline PRIMARY KEY (ProjectBaselineId, KeyDeliverableId),
        CONSTRAINT CK_KeyDeliverableBaseline_Summary
            CHECK (IsSummary = 0 OR (PlannedHours IS NULL AND PlannedBudget IS NULL))
    );
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_KeyDeliverableBaseline_KeyDeliverable'
      AND object_id = OBJECT_ID(N'app.KeyDeliverableBaseline')
)
    CREATE INDEX IX_KeyDeliverableBaseline_KeyDeliverable
        ON app.KeyDeliverableBaseline (KeyDeliverableId);
GO
