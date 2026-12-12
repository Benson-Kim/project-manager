-- 128_pmo_external_rbac_visibility.sql:
--   1. Extend app.ProjectPermissionOverride.Verb CHECK constraint to include 'read'.
--   2. Add app.ProjectAssignee.IsExternal BIT DEFAULT 0 for client/vendor visibility control.
--   3. Add VisibilityScope ('Internal' | 'Shared', DEFAULT 'Shared') to Note, Meeting, RiskIssue,
--      and KeyDeliverable so external members never see internal working items.
--   4. Create app.PermissionTemplate and seed 5 built-in presets (Client, Executive Sponsor,
--      Finance, External Vendor, Auditor).
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

IF EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_ProjectPermissionOverride_Verb'
      AND parent_object_id = OBJECT_ID(N'app.ProjectPermissionOverride')
)
BEGIN
    ALTER TABLE app.ProjectPermissionOverride
        DROP CONSTRAINT CK_ProjectPermissionOverride_Verb;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_ProjectPermissionOverride_Verb'
      AND parent_object_id = OBJECT_ID(N'app.ProjectPermissionOverride')
)
BEGIN
    ALTER TABLE app.ProjectPermissionOverride WITH CHECK
        ADD CONSTRAINT CK_ProjectPermissionOverride_Verb
            CHECK (Verb IN ('read', 'create', 'update', 'delete'));
END;
GO

IF COL_LENGTH(N'app.ProjectAssignee', N'IsExternal') IS NULL
BEGIN
    ALTER TABLE app.ProjectAssignee
        ADD IsExternal BIT NOT NULL CONSTRAINT DF_ProjectAssignee_IsExternal DEFAULT 0;
END;
GO

IF COL_LENGTH(N'app.Note', N'VisibilityScope') IS NULL
BEGIN
    ALTER TABLE app.Note
        ADD VisibilityScope VARCHAR(10) NOT NULL CONSTRAINT DF_Note_VisibilityScope DEFAULT 'Shared';
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_Note_VisibilityScope' AND parent_object_id = OBJECT_ID(N'app.Note')
)
BEGIN
    ALTER TABLE app.Note WITH CHECK
        ADD CONSTRAINT CK_Note_VisibilityScope CHECK (VisibilityScope IN ('Internal', 'Shared'));
END;
GO

IF COL_LENGTH(N'app.Meeting', N'VisibilityScope') IS NULL
BEGIN
    ALTER TABLE app.Meeting
        ADD VisibilityScope VARCHAR(10) NOT NULL CONSTRAINT DF_Meeting_VisibilityScope DEFAULT 'Shared';
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_Meeting_VisibilityScope' AND parent_object_id = OBJECT_ID(N'app.Meeting')
)
BEGIN
    ALTER TABLE app.Meeting WITH CHECK
        ADD CONSTRAINT CK_Meeting_VisibilityScope CHECK (VisibilityScope IN ('Internal', 'Shared'));
END;
GO

IF COL_LENGTH(N'app.RiskIssue', N'VisibilityScope') IS NULL
BEGIN
    ALTER TABLE app.RiskIssue
        ADD VisibilityScope VARCHAR(10) NOT NULL CONSTRAINT DF_RiskIssue_VisibilityScope DEFAULT 'Shared';
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_RiskIssue_VisibilityScope' AND parent_object_id = OBJECT_ID(N'app.RiskIssue')
)
BEGIN
    ALTER TABLE app.RiskIssue WITH CHECK
        ADD CONSTRAINT CK_RiskIssue_VisibilityScope CHECK (VisibilityScope IN ('Internal', 'Shared'));
END;
GO

IF COL_LENGTH(N'app.KeyDeliverable', N'VisibilityScope') IS NULL
BEGIN
    ALTER TABLE app.KeyDeliverable
        ADD VisibilityScope VARCHAR(10) NOT NULL CONSTRAINT DF_KeyDeliverable_VisibilityScope DEFAULT 'Shared';
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_KeyDeliverable_VisibilityScope' AND parent_object_id = OBJECT_ID(N'app.KeyDeliverable')
)
BEGIN
    ALTER TABLE app.KeyDeliverable WITH CHECK
        ADD CONSTRAINT CK_KeyDeliverable_VisibilityScope CHECK (VisibilityScope IN ('Internal', 'Shared'));
END;
GO

IF OBJECT_ID(N'app.PermissionTemplate', N'U') IS NULL
BEGIN
    CREATE TABLE app.PermissionTemplate (
        PermissionTemplateId INT           IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_PermissionTemplate PRIMARY KEY,
        [Name]               NVARCHAR(100) NOT NULL,
        [Description]        NVARCHAR(400) NULL,
        DefaultAccessLevel   NVARCHAR(20)  NOT NULL
            CONSTRAINT FK_PermissionTemplate_AccessLevel REFERENCES auth.AccessLevel (Name),
        DefaultIsExternal    BIT           NOT NULL
            CONSTRAINT DF_PermissionTemplate_IsExternal DEFAULT 0,
        OverridesJson        NVARCHAR(MAX) NOT NULL
            CONSTRAINT DF_PermissionTemplate_OverridesJson DEFAULT N'[]',
        IsBuiltIn            BIT           NOT NULL
            CONSTRAINT DF_PermissionTemplate_IsBuiltIn DEFAULT 0,
        SortOrder            INT           NOT NULL
            CONSTRAINT DF_PermissionTemplate_SortOrder DEFAULT 0,
        IsDeleted            BIT           NOT NULL
            CONSTRAINT DF_PermissionTemplate_IsDeleted DEFAULT 0,
        DeletedAtUtc         DATETIME2     NULL,
        DeletedBy            INT           NULL,
        CreatedAtUtc         DATETIME2     NOT NULL
            CONSTRAINT DF_PermissionTemplate_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy            INT           NOT NULL
            CONSTRAINT DF_PermissionTemplate_CreatedBy DEFAULT 0,
        UpdatedAtUtc         DATETIME2     NULL,
        UpdatedBy            INT           NULL,
        RowVer               ROWVERSION    NOT NULL,
        CONSTRAINT CK_PermissionTemplate_OverridesJson CHECK (ISJSON(OverridesJson) = 1)
    );
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_PermissionTemplate_Name'
      AND object_id = OBJECT_ID(N'app.PermissionTemplate')
)
BEGIN
    CREATE UNIQUE INDEX UX_PermissionTemplate_Name
        ON app.PermissionTemplate ([Name])
        WHERE IsDeleted = 0;
END;
GO

DECLARE @Templates TABLE (
    [Name]             NVARCHAR(100) NOT NULL,
    [Description]      NVARCHAR(400) NOT NULL,
    DefaultAccessLevel NVARCHAR(20)  NOT NULL,
    DefaultIsExternal  BIT           NOT NULL,
    OverridesJson      NVARCHAR(MAX) NOT NULL,
    SortOrder          INT           NOT NULL
);

INSERT INTO @Templates ([Name], [Description], DefaultAccessLevel, DefaultIsExternal, OverridesJson, SortOrder)
VALUES
    (
        N'Client',
        N'External client viewer with read-only access to shared deliverables, requirements, decisions, boards, checklists, and risks while hiding financials, internal notes, and operational registers.',
        N'Viewer',
        1,
        N'[{"module":"assumptions-constraints","verb":"read","allowed":false},{"module":"bpmn","verb":"read","allowed":false},{"module":"cross-links","verb":"read","allowed":false},{"module":"daily-activities","verb":"read","allowed":false},{"module":"financial-tax-invoices","verb":"read","allowed":false},{"module":"financials","verb":"read","allowed":false},{"module":"keywords","verb":"read","allowed":false},{"module":"meetings","verb":"read","allowed":false},{"module":"notes","verb":"read","allowed":false},{"module":"page-notes","verb":"read","allowed":false},{"module":"parking-lot","verb":"read","allowed":false},{"module":"questions-answers","verb":"read","allowed":false},{"module":"stakeholders","verb":"read","allowed":false},{"module":"suppliers","verb":"read","allowed":false},{"module":"todo-alerts","verb":"read","allowed":false},{"module":"todo-items","verb":"read","allowed":false},{"module":"whiteboard","verb":"read","allowed":false}]',
        1
    ),
    (
        N'Executive Sponsor',
        N'Read-across sponsor who can also log and update board/sponsor decisions without editing operational delivery trackers.',
        N'Viewer',
        0,
        N'[{"module":"decisions","verb":"create","allowed":true},{"module":"decisions","verb":"update","allowed":true}]',
        2
    ),
    (
        N'Finance',
        N'Read-only across project planning with full create, update, and delete control over budgets, tax profiles, and invoices.',
        N'Viewer',
        0,
        N'[{"module":"financials","verb":"create","allowed":true},{"module":"financials","verb":"update","allowed":true},{"module":"financials","verb":"delete","allowed":true},{"module":"financial-tax-invoices","verb":"create","allowed":true},{"module":"financial-tax-invoices","verb":"update","allowed":true},{"module":"financial-tax-invoices","verb":"delete","allowed":true}]',
        3
    ),
    (
        N'External Vendor',
        N'External delivery contributor on boards, checklists, and daily activities while hiding financials, objectives, stakeholders, suppliers, and internal notes.',
        N'Contributor',
        1,
        N'[{"module":"assumptions-constraints","verb":"read","allowed":false},{"module":"cross-links","verb":"read","allowed":false},{"module":"decisions","verb":"read","allowed":false},{"module":"financial-tax-invoices","verb":"read","allowed":false},{"module":"financials","verb":"read","allowed":false},{"module":"notes","verb":"read","allowed":false},{"module":"objectives","verb":"read","allowed":false},{"module":"page-notes","verb":"read","allowed":false},{"module":"stakeholders","verb":"read","allowed":false},{"module":"suppliers","verb":"read","allowed":false},{"module":"todo-alerts","verb":"read","allowed":false}]',
        4
    ),
    (
        N'Auditor',
        N'Unrestricted internal read-only viewer across every project section with zero write overrides.',
        N'Viewer',
        0,
        N'[]',
        5
    );

UPDATE t SET
    t.[Description] = s.[Description],
    t.DefaultAccessLevel = s.DefaultAccessLevel,
    t.DefaultIsExternal = s.DefaultIsExternal,
    t.OverridesJson = s.OverridesJson,
    t.IsBuiltIn = 1,
    t.SortOrder = s.SortOrder
FROM app.PermissionTemplate t
JOIN @Templates s ON s.[Name] = t.[Name]
WHERE t.IsDeleted = 0;

INSERT INTO app.PermissionTemplate ([Name], [Description], DefaultAccessLevel, DefaultIsExternal, OverridesJson, IsBuiltIn, SortOrder, CreatedBy)
SELECT s.[Name], s.[Description], s.DefaultAccessLevel, s.DefaultIsExternal, s.OverridesJson, 1, s.SortOrder, 0
FROM @Templates s
WHERE NOT EXISTS (
    SELECT 1 FROM app.PermissionTemplate t WHERE t.[Name] = s.[Name] AND t.IsDeleted = 0
);
GO
