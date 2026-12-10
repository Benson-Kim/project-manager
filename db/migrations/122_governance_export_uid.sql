-- 122_governance_export_uid.sql — ExportUid for the governance registers.
-- Migration 102 gave app.Requirement and app.KeyDeliverable the key a row keeps across an export and
-- an import, and said every later exportable table takes the same column and index. The seven
-- project-scoped governance tables are the next ones: a transfer file names their rows by ExportUid
-- and by nothing else, because an id is an INT IDENTITY of one database.
-- The three report child tables (revision, approval, distribution) get no column: they belong to one
-- report, carry no reference of their own, and are written out whole with their parent, so the
-- parent's ExportUid and their SortOrder already name them.
-- Additive and idempotent; existing rows each get their own value.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.ProjectStage', N'ExportUid') IS NULL
BEGIN
    ALTER TABLE app.ProjectStage
        ADD ExportUid UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_ProjectStage_ExportUid DEFAULT NEWID();
END
GO

IF COL_LENGTH(N'app.Tolerance', N'ExportUid') IS NULL
BEGIN
    ALTER TABLE app.Tolerance
        ADD ExportUid UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_Tolerance_ExportUid DEFAULT NEWID();
END
GO

IF COL_LENGTH(N'app.QualityRecord', N'ExportUid') IS NULL
BEGIN
    ALTER TABLE app.QualityRecord
        ADD ExportUid UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_QualityRecord_ExportUid DEFAULT NEWID();
END
GO

IF COL_LENGTH(N'app.ProjectBenefit', N'ExportUid') IS NULL
BEGIN
    ALTER TABLE app.ProjectBenefit
        ADD ExportUid UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_ProjectBenefit_ExportUid DEFAULT NEWID();
END
GO

IF COL_LENGTH(N'app.FollowOnAction', N'ExportUid') IS NULL
BEGIN
    ALTER TABLE app.FollowOnAction
        ADD ExportUid UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_FollowOnAction_ExportUid DEFAULT NEWID();
END
GO

IF COL_LENGTH(N'app.Lesson', N'ExportUid') IS NULL
BEGIN
    ALTER TABLE app.Lesson
        ADD ExportUid UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_Lesson_ExportUid DEFAULT NEWID();
END
GO

IF COL_LENGTH(N'app.GovernanceReport', N'ExportUid') IS NULL
BEGIN
    ALTER TABLE app.GovernanceReport
        ADD ExportUid UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_GovernanceReport_ExportUid DEFAULT NEWID();
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_ProjectStage_Project_ExportUid'
               AND object_id = OBJECT_ID(N'app.ProjectStage'))
    CREATE UNIQUE INDEX UX_ProjectStage_Project_ExportUid
        ON app.ProjectStage (ProjectId, ExportUid);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Tolerance_Project_ExportUid'
               AND object_id = OBJECT_ID(N'app.Tolerance'))
    CREATE UNIQUE INDEX UX_Tolerance_Project_ExportUid
        ON app.Tolerance (ProjectId, ExportUid);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_QualityRecord_Project_ExportUid'
               AND object_id = OBJECT_ID(N'app.QualityRecord'))
    CREATE UNIQUE INDEX UX_QualityRecord_Project_ExportUid
        ON app.QualityRecord (ProjectId, ExportUid);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_ProjectBenefit_Project_ExportUid'
               AND object_id = OBJECT_ID(N'app.ProjectBenefit'))
    CREATE UNIQUE INDEX UX_ProjectBenefit_Project_ExportUid
        ON app.ProjectBenefit (ProjectId, ExportUid);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_FollowOnAction_Project_ExportUid'
               AND object_id = OBJECT_ID(N'app.FollowOnAction'))
    CREATE UNIQUE INDEX UX_FollowOnAction_Project_ExportUid
        ON app.FollowOnAction (ProjectId, ExportUid);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Lesson_Project_ExportUid'
               AND object_id = OBJECT_ID(N'app.Lesson'))
    CREATE UNIQUE INDEX UX_Lesson_Project_ExportUid
        ON app.Lesson (ProjectId, ExportUid);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_GovernanceReport_Project_ExportUid'
               AND object_id = OBJECT_ID(N'app.GovernanceReport'))
    CREATE UNIQUE INDEX UX_GovernanceReport_Project_ExportUid
        ON app.GovernanceReport (ProjectId, ExportUid);
GO
