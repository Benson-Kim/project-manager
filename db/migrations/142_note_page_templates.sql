-- 142_note_page_templates.sql — page templates the user owns (ADR-0093):
--   1. app.NotePageTemplate: a page template a person designed. ProjectId NULL is its owner's
--      personal template; with a ProjectId it is shared with that project's members and kept by
--      its Managers. A name is unique within its scope (the owner's personal templates, or one
--      project's shared ones). The body is rich text the application sanitised before saving, of
--      at most 100000 characters.
--   2. app.NotePageTemplateHiddenStarter: the built-in starters a person took out of their own
--      Insert menu, one row per person and starter key.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

-- ---------------------------------------------------------------------------
-- 1. app.NotePageTemplate
-- ---------------------------------------------------------------------------
IF OBJECT_ID(N'app.NotePageTemplate', N'U') IS NULL
BEGIN
    CREATE TABLE app.NotePageTemplate (
        NotePageTemplateId INT           IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_NotePageTemplate PRIMARY KEY,
        Name               NVARCHAR(120) NOT NULL,
        Description        NVARCHAR(300) NULL,
        Title              NVARCHAR(200) NULL,
        FontFamily         NVARCHAR(20)  NOT NULL
            CONSTRAINT DF_NotePageTemplate_FontFamily DEFAULT N'font-sans',
        FontSize           NVARCHAR(8)   NOT NULL
            CONSTRAINT DF_NotePageTemplate_FontSize DEFAULT N'15px',
        Html               NVARCHAR(MAX) NOT NULL,
        OwnerUserId        INT           NOT NULL
            CONSTRAINT FK_NotePageTemplate_Owner REFERENCES auth.[User] (UserId),
        ProjectId          INT           NULL
            CONSTRAINT FK_NotePageTemplate_Project REFERENCES app.Project (ProjectId),
        CreatedAtUtc       DATETIME2     NOT NULL
            CONSTRAINT DF_NotePageTemplate_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy          INT           NOT NULL
            CONSTRAINT FK_NotePageTemplate_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc       DATETIME2     NULL,
        UpdatedBy          INT           NULL
            CONSTRAINT FK_NotePageTemplate_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer             ROWVERSION    NOT NULL,
        CONSTRAINT CK_NotePageTemplate_Name CHECK (LEN(LTRIM(RTRIM(Name))) > 0),
        CONSTRAINT CK_NotePageTemplate_FontFamily
            CHECK (FontFamily IN (N'font-sans', N'font-serif', N'font-mono', N'font-display')),
        CONSTRAINT CK_NotePageTemplate_FontSize
            CHECK (FontSize IN (N'14px', N'15px', N'16px', N'17px', N'20px')),
        CONSTRAINT CK_NotePageTemplate_Html CHECK (LEN(Html) <= 100000)
    );
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_NotePageTemplate_PersonalName'
      AND object_id = OBJECT_ID(N'app.NotePageTemplate')
)
    CREATE UNIQUE INDEX UX_NotePageTemplate_PersonalName
        ON app.NotePageTemplate (OwnerUserId, Name)
        WHERE ProjectId IS NULL;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_NotePageTemplate_SharedName'
      AND object_id = OBJECT_ID(N'app.NotePageTemplate')
)
    CREATE UNIQUE INDEX UX_NotePageTemplate_SharedName
        ON app.NotePageTemplate (ProjectId, Name)
        WHERE ProjectId IS NOT NULL;
GO

-- ---------------------------------------------------------------------------
-- 2. app.NotePageTemplateHiddenStarter
-- ---------------------------------------------------------------------------
IF OBJECT_ID(N'app.NotePageTemplateHiddenStarter', N'U') IS NULL
BEGIN
    CREATE TABLE app.NotePageTemplateHiddenStarter (
        UserId      INT          NOT NULL
            CONSTRAINT FK_NotePageTemplateHiddenStarter_User REFERENCES auth.[User] (UserId),
        StarterKey  NVARCHAR(40) NOT NULL,
        HiddenAtUtc DATETIME2    NOT NULL
            CONSTRAINT DF_NotePageTemplateHiddenStarter_HiddenAtUtc DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_NotePageTemplateHiddenStarter PRIMARY KEY (UserId, StarterKey),
        CONSTRAINT CK_NotePageTemplateHiddenStarter_Key CHECK (LEN(StarterKey) > 0)
    );
END;
GO
