-- 141_pmo_minutes_print_template.sql — meeting minutes laid out the way they print (ADR-0092):
--   1. app.MinutesPrintTemplate: a saved print layout. ProjectId NULL is its owner's personal
--      template; with a ProjectId it is shared with that project's members and kept by its Managers.
--      A name is unique within its scope (the owner's personal templates, or one project's shared
--      ones), and each scope has at most one default.
--   2. app.Meeting gains PrintLayoutJson: the meeting's own arrangement. NULL means the default
--      template, then the built-in layout.
--   A layout is JSON version 1 (page, header, footer, sections, fields) of at most 20000 characters;
--   the procedures check the version, the application checks every key.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

-- ---------------------------------------------------------------------------
-- 1. app.MinutesPrintTemplate
-- ---------------------------------------------------------------------------
IF OBJECT_ID(N'app.MinutesPrintTemplate', N'U') IS NULL
BEGIN
    CREATE TABLE app.MinutesPrintTemplate (
        MinutesPrintTemplateId INT           IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_MinutesPrintTemplate PRIMARY KEY,
        Name                   NVARCHAR(120) NOT NULL,
        OwnerUserId            INT           NOT NULL
            CONSTRAINT FK_MinutesPrintTemplate_Owner REFERENCES auth.[User] (UserId),
        ProjectId              INT           NULL
            CONSTRAINT FK_MinutesPrintTemplate_Project REFERENCES app.Project (ProjectId),
        LayoutJson             NVARCHAR(MAX) NOT NULL,
        IsDefault              BIT           NOT NULL
            CONSTRAINT DF_MinutesPrintTemplate_IsDefault DEFAULT 0,
        CreatedAtUtc           DATETIME2     NOT NULL
            CONSTRAINT DF_MinutesPrintTemplate_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy              INT           NOT NULL
            CONSTRAINT FK_MinutesPrintTemplate_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc           DATETIME2     NULL,
        UpdatedBy              INT           NULL
            CONSTRAINT FK_MinutesPrintTemplate_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer                 ROWVERSION    NOT NULL,
        CONSTRAINT CK_MinutesPrintTemplate_Name CHECK (LEN(LTRIM(RTRIM(Name))) > 0),
        CONSTRAINT CK_MinutesPrintTemplate_LayoutJson
            CHECK (ISJSON(LayoutJson) = 1 AND LEN(LayoutJson) <= 20000)
    );
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_MinutesPrintTemplate_PersonalName'
      AND object_id = OBJECT_ID(N'app.MinutesPrintTemplate')
)
    CREATE UNIQUE INDEX UX_MinutesPrintTemplate_PersonalName
        ON app.MinutesPrintTemplate (OwnerUserId, Name)
        WHERE ProjectId IS NULL;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_MinutesPrintTemplate_SharedName'
      AND object_id = OBJECT_ID(N'app.MinutesPrintTemplate')
)
    CREATE UNIQUE INDEX UX_MinutesPrintTemplate_SharedName
        ON app.MinutesPrintTemplate (ProjectId, Name)
        WHERE ProjectId IS NOT NULL;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_MinutesPrintTemplate_PersonalDefault'
      AND object_id = OBJECT_ID(N'app.MinutesPrintTemplate')
)
    CREATE UNIQUE INDEX UX_MinutesPrintTemplate_PersonalDefault
        ON app.MinutesPrintTemplate (OwnerUserId)
        WHERE ProjectId IS NULL AND IsDefault = 1;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_MinutesPrintTemplate_SharedDefault'
      AND object_id = OBJECT_ID(N'app.MinutesPrintTemplate')
)
    CREATE UNIQUE INDEX UX_MinutesPrintTemplate_SharedDefault
        ON app.MinutesPrintTemplate (ProjectId)
        WHERE ProjectId IS NOT NULL AND IsDefault = 1;
GO

-- ---------------------------------------------------------------------------
-- 2. app.Meeting.PrintLayoutJson
-- ---------------------------------------------------------------------------
IF COL_LENGTH(N'app.Meeting', N'PrintLayoutJson') IS NULL
BEGIN
    ALTER TABLE app.Meeting
        ADD PrintLayoutJson NVARCHAR(MAX) NULL;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_Meeting_PrintLayoutJson'
      AND parent_object_id = OBJECT_ID(N'app.Meeting')
)
BEGIN
    ALTER TABLE app.Meeting WITH CHECK
        ADD CONSTRAINT CK_Meeting_PrintLayoutJson
            CHECK (PrintLayoutJson IS NULL OR (ISJSON(PrintLayoutJson) = 1 AND LEN(PrintLayoutJson) <= 20000));
END;
GO
