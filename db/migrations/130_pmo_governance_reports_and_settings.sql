-- 130_pmo_governance_reports_and_settings.sql — governance settings and status reports:
--   1. app.Project gains ProjectCode, GovernanceMode ('Standard' | 'PRINCE2') and TailoringNotes.
--   2. app.GovernanceSettings: one row (SettingsId = 1) holding the numbering, link and footer rules.
--   3. app.GovernanceReport: one authored document of a project ('PSR' status packs for every
--      project, plus the PRINCE2 report codes), Draft until finalised, with its body as JSON and a
--      snapshot frozen when it becomes Final. A live document number is unique within its project.
--      VisibilityScope ('Internal' | 'Shared', DEFAULT 'Shared') hides an Internal report from the
--      project's external members, as migration 128 does for notes, meetings, risks and deliverables.
--   4. app.GovernanceReportRevision, app.GovernanceReportApproval and
--      app.GovernanceReportDistribution: the cover block's revision history, sign-off and issue list.
-- The PRINCE2 governance migrations create some of these objects with the same names. Every create
-- is guarded and every column, constraint and index this branch relies on is ensured separately,
-- so either order of deployment ends with the same usable shape. StageId carries no foreign key:
-- stages do not exist until the PRINCE2 migrations add them.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

-- ---------------------------------------------------------------------------
-- 1. app.Project governance metadata
-- ---------------------------------------------------------------------------
IF COL_LENGTH(N'app.Project', N'ProjectCode') IS NULL
BEGIN
    ALTER TABLE app.Project
        ADD ProjectCode NVARCHAR(32) NULL;
END;
GO

IF COL_LENGTH(N'app.Project', N'GovernanceMode') IS NULL
BEGIN
    ALTER TABLE app.Project
        ADD GovernanceMode NVARCHAR(20) NOT NULL
            CONSTRAINT DF_Project_GovernanceMode DEFAULT N'Standard';
END;
GO

IF COL_LENGTH(N'app.Project', N'TailoringNotes') IS NULL
BEGIN
    ALTER TABLE app.Project
        ADD TailoringNotes NVARCHAR(MAX) NULL;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_Project_GovernanceMode'
      AND parent_object_id = OBJECT_ID(N'app.Project')
)
BEGIN
    ALTER TABLE app.Project WITH CHECK
        ADD CONSTRAINT CK_Project_GovernanceMode
            CHECK (GovernanceMode IN (N'Standard', N'PRINCE2'));
END;
GO

-- ---------------------------------------------------------------------------
-- 2. Singleton app.GovernanceSettings (SettingsId = 1)
-- ---------------------------------------------------------------------------
IF OBJECT_ID(N'app.GovernanceSettings', N'U') IS NULL
BEGIN
    CREATE TABLE app.GovernanceSettings (
        SettingsId                     INT           NOT NULL
            CONSTRAINT PK_GovernanceSettings PRIMARY KEY
            CONSTRAINT CK_GovernanceSettings_Singleton CHECK (SettingsId = 1),
        DefaultGovernanceMode          NVARCHAR(20)  NOT NULL
            CONSTRAINT DF_GovernanceSettings_DefaultMode DEFAULT N'Standard',
        DocumentPrefix                 NVARCHAR(32)  NOT NULL
            CONSTRAINT DF_GovernanceSettings_Prefix DEFAULT N'',
        DocumentNumberPattern          NVARCHAR(120) NOT NULL
            CONSTRAINT DF_GovernanceSettings_Pattern DEFAULT N'{PREFIX}-{PROJECT}-{CODE}-{SEQ}',
        DocumentLinkBase               NVARCHAR(500) NOT NULL
            CONSTRAINT DF_GovernanceSettings_LinkBase DEFAULT N'',
        ReportFooterNotice             NVARCHAR(500) NOT NULL
            CONSTRAINT DF_GovernanceSettings_Footer DEFAULT N'Note: This document is only valid on the day it was printed.',
        IncludeOverviewAdviceByDefault BIT           NOT NULL
            CONSTRAINT DF_GovernanceSettings_Advice DEFAULT 0,
        UpdatedAtUtc                   DATETIME2     NULL,
        UpdatedBy                      INT           NULL,
        RowVer                         ROWVERSION    NOT NULL,
        CONSTRAINT CK_GovernanceSettings_DefaultMode CHECK (DefaultGovernanceMode IN (N'Standard', N'PRINCE2'))
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM app.GovernanceSettings WHERE SettingsId = 1)
BEGIN
    INSERT INTO app.GovernanceSettings (SettingsId)
    VALUES (1);
END;
GO

-- ---------------------------------------------------------------------------
-- 3. app.GovernanceReport
-- ---------------------------------------------------------------------------
IF OBJECT_ID(N'app.GovernanceReport', N'U') IS NULL
BEGIN
    CREATE TABLE app.GovernanceReport (
        ReportId                 INT           IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_GovernanceReport PRIMARY KEY,
        ProjectId                INT           NOT NULL
            CONSTRAINT FK_GovernanceReport_Project FOREIGN KEY REFERENCES app.Project (ProjectId),
        ReportType               VARCHAR(4)    NOT NULL,
        StageId                  INT           NULL,
        WorkPackageDeliverableId INT           NULL
            CONSTRAINT FK_GovernanceReport_Deliverable FOREIGN KEY REFERENCES app.KeyDeliverable (KeyDeliverableId),
        RiskIssueId              INT           NULL
            CONSTRAINT FK_GovernanceReport_RiskIssue FOREIGN KEY REFERENCES app.RiskIssue (RiskIssueId),
        Title                    NVARCHAR(255) NOT NULL,
        DocumentNumber           NVARCHAR(120) NOT NULL,
        VersionLabel             NVARCHAR(20)  NOT NULL
            CONSTRAINT DF_GovernanceReport_Version DEFAULT N'0.1',
        ReleaseState             VARCHAR(10)   NOT NULL
            CONSTRAINT DF_GovernanceReport_Release DEFAULT 'Draft',
        OverallRag               VARCHAR(10)   NOT NULL
            CONSTRAINT DF_GovernanceReport_Rag DEFAULT 'Green',
        VisibilityScope          VARCHAR(10)   NOT NULL
            CONSTRAINT DF_GovernanceReport_VisibilityScope DEFAULT 'Shared',
        ReportDate               DATE          NOT NULL,
        PeriodStart              DATE          NULL,
        PeriodEnd                DATE          NULL,
        NextRevisionDate         DATE          NULL,
        AuthorUserId             INT           NOT NULL
            CONSTRAINT FK_GovernanceReport_Author FOREIGN KEY REFERENCES auth.[User] (UserId),
        AuthorName               NVARCHAR(255) NOT NULL,
        OwnerName                NVARCHAR(255) NULL,
        ClientName               NVARCHAR(255) NULL,
        DocumentLink             NVARCHAR(500) NULL,
        BodyJson                 NVARCHAR(MAX) NOT NULL,
        SnapshotJson             NVARCHAR(MAX) NULL,
        FinalizedAtUtc           DATETIME2     NULL,
        FinalizedByUserId        INT           NULL
            CONSTRAINT FK_GovernanceReport_FinalizedBy FOREIGN KEY REFERENCES auth.[User] (UserId),
        IsDeleted                BIT           NOT NULL
            CONSTRAINT DF_GovernanceReport_IsDeleted DEFAULT 0,
        DeletedAtUtc             DATETIME2     NULL,
        DeletedBy                INT           NULL,
        CreatedAtUtc             DATETIME2     NOT NULL
            CONSTRAINT DF_GovernanceReport_CreatedAt DEFAULT SYSUTCDATETIME(),
        CreatedBy                INT           NOT NULL
            CONSTRAINT DF_GovernanceReport_CreatedBy DEFAULT 0,
        UpdatedAtUtc             DATETIME2     NULL,
        UpdatedBy                INT           NULL,
        RowVer                   ROWVERSION    NOT NULL,
        CONSTRAINT CK_GovernanceReport_Type CHECK (ReportType IN ('PSR', 'CKR', 'HGR', 'ESR', 'EPR', 'EXR', 'ISR', 'LER', 'PID')),
        CONSTRAINT CK_GovernanceReport_Release CHECK (ReleaseState IN ('Draft', 'Final')),
        CONSTRAINT CK_GovernanceReport_Rag CHECK (OverallRag IN ('Green', 'Amber', 'Red')),
        CONSTRAINT CK_GovernanceReport_VisibilityScope CHECK (VisibilityScope IN ('Internal', 'Shared')),
        CONSTRAINT CK_GovernanceReport_BodyJson CHECK (ISJSON(BodyJson) = 1),
        CONSTRAINT CK_GovernanceReport_SnapshotJson CHECK (SnapshotJson IS NULL OR ISJSON(SnapshotJson) = 1)
    );
END;
GO

-- A table created first by the PRINCE2 migrations has no overall RAG and no 'PSR' type.
IF COL_LENGTH(N'app.GovernanceReport', N'OverallRag') IS NULL
BEGIN
    ALTER TABLE app.GovernanceReport
        ADD OverallRag VARCHAR(10) NOT NULL
            CONSTRAINT DF_GovernanceReport_Rag DEFAULT 'Green';
END;
GO

IF COL_LENGTH(N'app.GovernanceReport', N'VisibilityScope') IS NULL
BEGIN
    ALTER TABLE app.GovernanceReport
        ADD VisibilityScope VARCHAR(10) NOT NULL
            CONSTRAINT DF_GovernanceReport_VisibilityScope DEFAULT 'Shared';
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_GovernanceReport_VisibilityScope'
      AND parent_object_id = OBJECT_ID(N'app.GovernanceReport')
)
BEGIN
    ALTER TABLE app.GovernanceReport WITH CHECK
        ADD CONSTRAINT CK_GovernanceReport_VisibilityScope
            CHECK (VisibilityScope IN ('Internal', 'Shared'));
END;
GO

IF EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_GovernanceReport_Type'
      AND parent_object_id = OBJECT_ID(N'app.GovernanceReport')
      AND [definition] NOT LIKE N'%''PSR''%'
)
BEGIN
    ALTER TABLE app.GovernanceReport DROP CONSTRAINT CK_GovernanceReport_Type;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_GovernanceReport_Type'
      AND parent_object_id = OBJECT_ID(N'app.GovernanceReport')
)
BEGIN
    ALTER TABLE app.GovernanceReport WITH CHECK
        ADD CONSTRAINT CK_GovernanceReport_Type
            CHECK (ReportType IN ('PSR', 'CKR', 'HGR', 'ESR', 'EPR', 'EXR', 'ISR', 'LER', 'PID'));
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_GovernanceReport_Rag'
      AND parent_object_id = OBJECT_ID(N'app.GovernanceReport')
)
BEGIN
    ALTER TABLE app.GovernanceReport WITH CHECK
        ADD CONSTRAINT CK_GovernanceReport_Rag
            CHECK (OverallRag IN ('Green', 'Amber', 'Red'));
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_GovernanceReport_BodyJson'
      AND parent_object_id = OBJECT_ID(N'app.GovernanceReport')
)
BEGIN
    ALTER TABLE app.GovernanceReport WITH CHECK
        ADD CONSTRAINT CK_GovernanceReport_BodyJson
            CHECK (ISJSON(BodyJson) = 1);
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_GovernanceReport_SnapshotJson'
      AND parent_object_id = OBJECT_ID(N'app.GovernanceReport')
)
BEGIN
    ALTER TABLE app.GovernanceReport WITH CHECK
        ADD CONSTRAINT CK_GovernanceReport_SnapshotJson
            CHECK (SnapshotJson IS NULL OR ISJSON(SnapshotJson) = 1);
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_GovernanceReport_Project_DocNum'
      AND object_id = OBJECT_ID(N'app.GovernanceReport')
)
BEGIN
    CREATE UNIQUE INDEX UX_GovernanceReport_Project_DocNum
        ON app.GovernanceReport (ProjectId, DocumentNumber)
        WHERE IsDeleted = 0;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_GovernanceReport_Project_Date'
      AND object_id = OBJECT_ID(N'app.GovernanceReport')
)
BEGIN
    CREATE INDEX IX_GovernanceReport_Project_Date
        ON app.GovernanceReport (ProjectId, ReportDate DESC, ReportId DESC)
        INCLUDE (ReportType, ReleaseState, OverallRag, DocumentNumber, VisibilityScope)
        WHERE IsDeleted = 0;
END;
GO

-- ---------------------------------------------------------------------------
-- 4. Revision history, approvals and distribution
-- ---------------------------------------------------------------------------
IF OBJECT_ID(N'app.GovernanceReportRevision', N'U') IS NULL
BEGIN
    CREATE TABLE app.GovernanceReportRevision (
        RevisionId           INT           IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_GovernanceReportRevision PRIMARY KEY,
        ReportId             INT           NOT NULL
            CONSTRAINT FK_GovernanceReportRevision_Report FOREIGN KEY REFERENCES app.GovernanceReport (ReportId),
        RevisionDate         DATE          NOT NULL,
        PreviousRevisionDate DATE          NULL,
        SummaryOfChanges     NVARCHAR(MAX) NULL,
        ChangesMarked        NVARCHAR(255) NULL,
        VersionLabel         NVARCHAR(20)  NOT NULL
            CONSTRAINT DF_GovernanceReportRevision_VersionLabel DEFAULT N'0.1',
        SortOrder            INT           NOT NULL
            CONSTRAINT DF_GovernanceReportRevision_SortOrder DEFAULT 0,
        CreatedByUserId      INT           NULL
            CONSTRAINT FK_GovernanceReportRevision_User FOREIGN KEY REFERENCES auth.[User] (UserId),
        CreatedByName        NVARCHAR(255) NULL,
        CreatedAtUtc         DATETIME2     NOT NULL
            CONSTRAINT DF_GovernanceReportRevision_CreatedAt DEFAULT SYSUTCDATETIME()
    );
END;
GO

IF COL_LENGTH(N'app.GovernanceReportRevision', N'CreatedByUserId') IS NULL
BEGIN
    ALTER TABLE app.GovernanceReportRevision
        ADD CreatedByUserId INT NULL
            CONSTRAINT FK_GovernanceReportRevision_User FOREIGN KEY REFERENCES auth.[User] (UserId);
END;
GO

IF COL_LENGTH(N'app.GovernanceReportRevision', N'CreatedByName') IS NULL
BEGIN
    ALTER TABLE app.GovernanceReportRevision
        ADD CreatedByName NVARCHAR(255) NULL;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_GovernanceReportRevision_Report'
      AND object_id = OBJECT_ID(N'app.GovernanceReportRevision')
)
BEGIN
    CREATE INDEX IX_GovernanceReportRevision_Report
        ON app.GovernanceReportRevision (ReportId, SortOrder);
END;
GO

IF OBJECT_ID(N'app.GovernanceReportApproval', N'U') IS NULL
BEGIN
    CREATE TABLE app.GovernanceReportApproval (
        ApprovalId     INT           IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_GovernanceReportApproval PRIMARY KEY,
        ReportId       INT           NOT NULL
            CONSTRAINT FK_GovernanceReportApproval_Report FOREIGN KEY REFERENCES app.GovernanceReport (ReportId),
        ApproverUserId INT           NULL
            CONSTRAINT FK_GovernanceReportApproval_User FOREIGN KEY REFERENCES auth.[User] (UserId),
        [Name]         NVARCHAR(255) NOT NULL,
        Title          NVARCHAR(255) NULL,
        SignatureText  NVARCHAR(255) NULL,
        ApprovalStatus NVARCHAR(20)  NOT NULL
            CONSTRAINT DF_GovernanceReportApproval_Status DEFAULT N'Pending',
        DateOfIssue    DATE          NULL,
        DecisionDate   DATE          NULL,
        VersionLabel   NVARCHAR(20)  NULL,
        Comments       NVARCHAR(500) NULL,
        SortOrder      INT           NOT NULL
            CONSTRAINT DF_GovernanceReportApproval_SortOrder DEFAULT 0,
        CreatedAtUtc   DATETIME2     NOT NULL
            CONSTRAINT DF_GovernanceReportApproval_CreatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedAtUtc   DATETIME2     NULL,
        UpdatedBy      INT           NULL,
        CONSTRAINT CK_GovernanceReportApproval_Status CHECK (ApprovalStatus IN (N'Pending', N'Approved', N'Rejected'))
    );
END;
GO

IF COL_LENGTH(N'app.GovernanceReportApproval', N'DecisionDate') IS NULL
BEGIN
    ALTER TABLE app.GovernanceReportApproval
        ADD DecisionDate DATE NULL;
END;
GO

IF COL_LENGTH(N'app.GovernanceReportApproval', N'Comments') IS NULL
BEGIN
    ALTER TABLE app.GovernanceReportApproval
        ADD Comments NVARCHAR(500) NULL;
END;
GO

IF COL_LENGTH(N'app.GovernanceReportApproval', N'UpdatedAtUtc') IS NULL
BEGIN
    ALTER TABLE app.GovernanceReportApproval
        ADD UpdatedAtUtc DATETIME2 NULL;
END;
GO

IF COL_LENGTH(N'app.GovernanceReportApproval', N'UpdatedBy') IS NULL
BEGIN
    ALTER TABLE app.GovernanceReportApproval
        ADD UpdatedBy INT NULL;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_GovernanceReportApproval_Report'
      AND object_id = OBJECT_ID(N'app.GovernanceReportApproval')
)
BEGIN
    CREATE INDEX IX_GovernanceReportApproval_Report
        ON app.GovernanceReportApproval (ReportId, SortOrder);
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_GovernanceReportApproval_Approver'
      AND object_id = OBJECT_ID(N'app.GovernanceReportApproval')
)
BEGIN
    CREATE INDEX IX_GovernanceReportApproval_Approver
        ON app.GovernanceReportApproval (ApproverUserId, ApprovalStatus)
        WHERE ApproverUserId IS NOT NULL;
END;
GO

IF OBJECT_ID(N'app.GovernanceReportDistribution', N'U') IS NULL
BEGIN
    CREATE TABLE app.GovernanceReportDistribution (
        DistributionId  INT           IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_GovernanceReportDistribution PRIMARY KEY,
        ReportId        INT           NOT NULL
            CONSTRAINT FK_GovernanceReportDistribution_Report FOREIGN KEY REFERENCES app.GovernanceReport (ReportId),
        StakeholderId   INT           NULL
            CONSTRAINT FK_GovernanceReportDistribution_Stakeholder FOREIGN KEY REFERENCES app.Stakeholder (StakeholderId),
        RecipientUserId INT           NULL
            CONSTRAINT FK_GovernanceReportDistribution_User FOREIGN KEY REFERENCES auth.[User] (UserId),
        [Name]          NVARCHAR(255) NOT NULL,
        Title           NVARCHAR(255) NULL,
        Email           NVARCHAR(255) NULL,
        DateOfIssue     DATE          NULL,
        VersionLabel    NVARCHAR(20)  NULL,
        SortOrder       INT           NOT NULL
            CONSTRAINT DF_GovernanceReportDistribution_SortOrder DEFAULT 0,
        CreatedAtUtc    DATETIME2     NOT NULL
            CONSTRAINT DF_GovernanceReportDistribution_CreatedAt DEFAULT SYSUTCDATETIME(),
        CreatedBy       INT           NOT NULL
            CONSTRAINT DF_GovernanceReportDistribution_CreatedBy DEFAULT 0
    );
END;
GO

IF COL_LENGTH(N'app.GovernanceReportDistribution', N'RecipientUserId') IS NULL
BEGIN
    ALTER TABLE app.GovernanceReportDistribution
        ADD RecipientUserId INT NULL
            CONSTRAINT FK_GovernanceReportDistribution_User FOREIGN KEY REFERENCES auth.[User] (UserId);
END;
GO

IF COL_LENGTH(N'app.GovernanceReportDistribution', N'Email') IS NULL
BEGIN
    ALTER TABLE app.GovernanceReportDistribution
        ADD Email NVARCHAR(255) NULL;
END;
GO

IF COL_LENGTH(N'app.GovernanceReportDistribution', N'CreatedBy') IS NULL
BEGIN
    ALTER TABLE app.GovernanceReportDistribution
        ADD CreatedBy INT NOT NULL
            CONSTRAINT DF_GovernanceReportDistribution_CreatedBy DEFAULT 0;
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_GovernanceReportDistribution_Report'
      AND object_id = OBJECT_ID(N'app.GovernanceReportDistribution')
)
BEGIN
    CREATE INDEX IX_GovernanceReportDistribution_Report
        ON app.GovernanceReportDistribution (ReportId, SortOrder);
END;
GO
