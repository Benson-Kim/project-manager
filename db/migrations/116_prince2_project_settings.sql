-- 116_prince2_project_settings.sql — the governance mode a project runs under, and the one row of
-- workspace-wide governance settings behind it.
--   Project.GovernanceMode: every project is 'Standard' until someone opts it in to 'PRINCE2'.
--     Nothing in an existing project changes: the mode only decides which extra surfaces appear.
--   Project.ProjectCode: the short identifier a generated document number carries. NULL is the
--     ordinary case; the app falls back to a slug of the project name.
--   Project.TailoringNotes: how the method was tailored for this project, in the user's words.
--   app.GovernanceSettings: one row, SettingsId = 1. Document prefix, numbering pattern, link base
--     and footer notice are the user's to set — the defaults here are deliberately neutral, so no
--     organisation's house style is baked into the product.
--   The PRINCE2 responsibility framework is seeded the way migration 071 seeds the other nine: as
--     data, not code. Its role names are shown from the app's messages.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.Project', N'GovernanceMode') IS NULL
    ALTER TABLE app.Project ADD [GovernanceMode] NVARCHAR(20) NOT NULL
        CONSTRAINT DF_Project_GovernanceMode DEFAULT N'Standard';
GO

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Project_GovernanceMode'
                 AND parent_object_id = OBJECT_ID(N'app.Project'))
    ALTER TABLE app.Project ADD CONSTRAINT CK_Project_GovernanceMode
        CHECK ([GovernanceMode] IN (N'Standard', N'PRINCE2'));
GO

IF COL_LENGTH(N'app.Project', N'ProjectCode') IS NULL
    ALTER TABLE app.Project ADD [ProjectCode] NVARCHAR(32) NULL;
GO

IF COL_LENGTH(N'app.Project', N'TailoringNotes') IS NULL
    ALTER TABLE app.Project ADD [TailoringNotes] NVARCHAR(MAX) NULL;
GO

IF OBJECT_ID(N'app.GovernanceSettings', N'U') IS NULL
    CREATE TABLE app.GovernanceSettings (
        SettingsId                     INT NOT NULL
            CONSTRAINT PK_GovernanceSettings PRIMARY KEY
            CONSTRAINT CK_GovernanceSettings_Singleton CHECK (SettingsId = 1),
        DefaultGovernanceMode          NVARCHAR(20) NOT NULL
            CONSTRAINT DF_GovernanceSettings_Mode DEFAULT N'Standard'
            CONSTRAINT CK_GovernanceSettings_Mode CHECK (DefaultGovernanceMode IN (N'Standard', N'PRINCE2')),
        -- Empty by default. A pattern's {PREFIX} collapses with its hyphen when this is blank.
        DocumentPrefix                 NVARCHAR(32) NOT NULL
            CONSTRAINT DF_GovernanceSettings_Prefix DEFAULT N'',
        DocumentNumberPattern          NVARCHAR(120) NOT NULL
            CONSTRAINT DF_GovernanceSettings_Pattern DEFAULT N'{PREFIX}-{PROJECT}-{CODE}-{SEQ}',
        -- Empty by default: a document then carries no link at all, rather than someone else's.
        DocumentLinkBase               NVARCHAR(500) NOT NULL
            CONSTRAINT DF_GovernanceSettings_LinkBase DEFAULT N'',
        ReportFooterNotice             NVARCHAR(500) NOT NULL
            CONSTRAINT DF_GovernanceSettings_Footer
            DEFAULT N'Note: This document is only valid on the day it was printed.',
        IncludeOverviewAdviceByDefault BIT NOT NULL
            CONSTRAINT DF_GovernanceSettings_Advice DEFAULT 0,
        UpdatedAtUtc                   DATETIME2 NULL,
        UpdatedBy                      INT NULL,
        RowVer                         ROWVERSION
    );
GO

IF NOT EXISTS (SELECT 1 FROM app.GovernanceSettings WHERE SettingsId = 1)
    INSERT INTO app.GovernanceSettings (SettingsId) VALUES (1);
GO

DECLARE @Frameworks TABLE (FrameworkCode NVARCHAR(16), DefaultRowKind NVARCHAR(16), SortOrder INT);
INSERT INTO @Frameworks VALUES
    (N'PRINCE2', N'WbsItem', 10);

INSERT INTO app.ResponsibilityFramework (FrameworkCode, DefaultRowKind, SortOrder)
SELECT f.FrameworkCode, f.DefaultRowKind, f.SortOrder
FROM @Frameworks f
WHERE NOT EXISTS (SELECT 1 FROM app.ResponsibilityFramework x WHERE x.FrameworkCode = f.FrameworkCode);

DECLARE @Roles TABLE (FrameworkCode NVARCHAR(16), RoleCode NVARCHAR(24), Abbrev NVARCHAR(4),
                      OnePerRow BIT, RequiredPerRow BIT, IsAssigneeRole BIT, SortOrder INT);
-- The work itself is the Project Manager's, so that is the framework's assignee role: a cell is
-- never stored for it, the WBS item's assignees are.
INSERT INTO @Roles VALUES
    (N'PRINCE2', N'EXECUTIVE', N'E', 1, 1, 0, 1),
    (N'PRINCE2', N'SENIOR_USER', N'SU', 0, 0, 0, 2),
    (N'PRINCE2', N'SENIOR_SUPPLIER', N'SS', 0, 0, 0, 3),
    (N'PRINCE2', N'PROJECT_MANAGER', N'PM', 0, 1, 1, 4),
    (N'PRINCE2', N'TEAM_MANAGER', N'TM', 0, 0, 0, 5),
    (N'PRINCE2', N'PROJECT_ASSURANCE', N'PA', 0, 0, 0, 6);

INSERT INTO app.ResponsibilityRole
    (FrameworkCode, RoleCode, Abbrev, OnePerRow, RequiredPerRow, IsAssigneeRole, SortOrder)
SELECT r.FrameworkCode, r.RoleCode, r.Abbrev, r.OnePerRow, r.RequiredPerRow, r.IsAssigneeRole, r.SortOrder
FROM @Roles r
WHERE NOT EXISTS (SELECT 1 FROM app.ResponsibilityRole x
                  WHERE x.FrameworkCode = r.FrameworkCode AND x.RoleCode = r.RoleCode);
GO
