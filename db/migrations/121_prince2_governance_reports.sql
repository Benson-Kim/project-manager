-- 121_prince2_governance_reports.sql — the reports engine: the management documents a board reads.
--   app.GovernanceReport: one authored document of a project. ReportType names which of the eight
--     it is (checkpoint, highlight, end stage, end project, exception, issue, lessons, or the
--     project initiation documentation). StageId, WorkPackageDeliverableId and RiskIssueId are the
--     subject a report is scoped to, where its type has one. BodyJson holds the authored content
--     and the tables drawn from the registers; SnapshotJson is written once, when the report is
--     released as Final, and freezes what the registers said at that moment, so a signed document
--     stays the record of what the board actually approved.
--   app.GovernanceReportRevision: the revision history table on every document's cover block.
--   app.GovernanceReportApproval: who approved it, in what capacity, against which version.
--   app.GovernanceReportDistribution: who it was issued to, and when.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.GovernanceReport', N'U') IS NULL
BEGIN
    CREATE TABLE app.GovernanceReport (
        ReportId                  INT            IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_GovernanceReport PRIMARY KEY,
        ProjectId                 INT            NOT NULL
            CONSTRAINT FK_GovernanceReport_Project REFERENCES app.Project (ProjectId),
        ReportType                VARCHAR(4)     NOT NULL
            CONSTRAINT CK_GovernanceReport_Type
            CHECK (ReportType IN ('CKR', 'HGR', 'ESR', 'EPR', 'EXR', 'ISR', 'LER', 'PID')),
        StageId                   INT            NULL
            CONSTRAINT FK_GovernanceReport_Stage REFERENCES app.ProjectStage (StageId),
        WorkPackageDeliverableId  INT            NULL
            CONSTRAINT FK_GovernanceReport_Deliverable
            REFERENCES app.KeyDeliverable (KeyDeliverableId),
        RiskIssueId               INT            NULL
            CONSTRAINT FK_GovernanceReport_RiskIssue REFERENCES app.RiskIssue (RiskIssueId),
        Title                     NVARCHAR(255)  NOT NULL,
        DocumentNumber            NVARCHAR(120)  NOT NULL,
        VersionLabel              NVARCHAR(20)   NOT NULL
            CONSTRAINT DF_GovernanceReport_VersionLabel DEFAULT N'0.1',
        ReleaseState              NVARCHAR(10)   NOT NULL
            CONSTRAINT DF_GovernanceReport_ReleaseState DEFAULT N'Draft'
            CONSTRAINT CK_GovernanceReport_ReleaseState
            CHECK (ReleaseState IN (N'Draft', N'Final')),
        ReportDate                DATE           NOT NULL,
        PeriodStart               DATE           NULL,
        PeriodEnd                 DATE           NULL,
        NextRevisionDate          DATE           NULL,
        AuthorUserId              INT            NOT NULL
            CONSTRAINT FK_GovernanceReport_Author REFERENCES auth.[User] (UserId),
        AuthorName                NVARCHAR(255)  NOT NULL,
        OwnerName                 NVARCHAR(255)  NULL,
        ClientName                NVARCHAR(255)  NULL,
        DocumentLink              NVARCHAR(500)  NULL,
        BodyJson                  NVARCHAR(MAX)  NOT NULL,
        SnapshotJson              NVARCHAR(MAX)  NULL,
        FinalizedAtUtc            DATETIME2      NULL,
        FinalizedByUserId         INT            NULL
            CONSTRAINT FK_GovernanceReport_FinalizedBy REFERENCES auth.[User] (UserId),
        IsDeleted                 BIT            NOT NULL
            CONSTRAINT DF_GovernanceReport_IsDeleted DEFAULT 0,
        DeletedAtUtc              DATETIME2      NULL,
        DeletedBy                 INT            NULL
            CONSTRAINT FK_GovernanceReport_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc              DATETIME2      NOT NULL
            CONSTRAINT DF_GovernanceReport_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy                 INT            NOT NULL
            CONSTRAINT FK_GovernanceReport_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc              DATETIME2      NULL,
        UpdatedBy                 INT            NULL
            CONSTRAINT FK_GovernanceReport_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer                    ROWVERSION     NOT NULL
    );
END;
GO

-- A document number identifies one document of a project; a deleted one releases its number.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_GovernanceReport_Project_DocNum'
                 AND object_id = OBJECT_ID(N'app.GovernanceReport'))
    CREATE UNIQUE INDEX UX_GovernanceReport_Project_DocNum
        ON app.GovernanceReport (ProjectId, DocumentNumber) WHERE IsDeleted = 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GovernanceReport_Project'
                 AND object_id = OBJECT_ID(N'app.GovernanceReport'))
    CREATE INDEX IX_GovernanceReport_Project
        ON app.GovernanceReport (ProjectId, ReportDate DESC) WHERE IsDeleted = 0;
GO

-- The portfolio hub reads an actor's own drafts and the documents awaiting their approval.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GovernanceReport_Author'
                 AND object_id = OBJECT_ID(N'app.GovernanceReport'))
    CREATE INDEX IX_GovernanceReport_Author
        ON app.GovernanceReport (AuthorUserId) WHERE IsDeleted = 0;
GO

IF OBJECT_ID(N'app.GovernanceReportRevision', N'U') IS NULL
BEGIN
    CREATE TABLE app.GovernanceReportRevision (
        RevisionId            INT            IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_GovernanceReportRevision PRIMARY KEY,
        ReportId              INT            NOT NULL
            CONSTRAINT FK_GovernanceReportRevision_Report
            REFERENCES app.GovernanceReport (ReportId),
        RevisionDate          DATE           NOT NULL,
        PreviousRevisionDate  DATE           NULL,
        SummaryOfChanges      NVARCHAR(MAX)  NULL,
        ChangesMarked         NVARCHAR(255)  NULL,
        VersionLabel          NVARCHAR(20)   NOT NULL
            CONSTRAINT DF_GovernanceReportRevision_VersionLabel DEFAULT N'0.1',
        SortOrder             INT            NOT NULL
            CONSTRAINT DF_GovernanceReportRevision_SortOrder DEFAULT 0,
        CreatedAtUtc          DATETIME2      NOT NULL
            CONSTRAINT DF_GovernanceReportRevision_CreatedAtUtc DEFAULT SYSUTCDATETIME()
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GovernanceReportRevision_Report'
                 AND object_id = OBJECT_ID(N'app.GovernanceReportRevision'))
    CREATE INDEX IX_GovernanceReportRevision_Report
        ON app.GovernanceReportRevision (ReportId, SortOrder);
GO

IF OBJECT_ID(N'app.GovernanceReportApproval', N'U') IS NULL
BEGIN
    CREATE TABLE app.GovernanceReportApproval (
        ApprovalId       INT            IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_GovernanceReportApproval PRIMARY KEY,
        ReportId         INT            NOT NULL
            CONSTRAINT FK_GovernanceReportApproval_Report
            REFERENCES app.GovernanceReport (ReportId),
        ApproverUserId   INT            NULL
            CONSTRAINT FK_GovernanceReportApproval_User REFERENCES auth.[User] (UserId),
        [Name]           NVARCHAR(255)  NOT NULL,
        Title            NVARCHAR(255)  NULL,
        SignatureText    NVARCHAR(255)  NULL,
        ApprovalStatus   NVARCHAR(20)   NOT NULL
            CONSTRAINT DF_GovernanceReportApproval_Status DEFAULT N'Pending'
            CONSTRAINT CK_GovernanceReportApproval_Status
            CHECK (ApprovalStatus IN (N'Pending', N'Approved', N'Rejected')),
        DateOfIssue      DATE           NULL,
        VersionLabel     NVARCHAR(20)   NULL,
        SortOrder        INT            NOT NULL
            CONSTRAINT DF_GovernanceReportApproval_SortOrder DEFAULT 0,
        CreatedAtUtc     DATETIME2      NOT NULL
            CONSTRAINT DF_GovernanceReportApproval_CreatedAtUtc DEFAULT SYSUTCDATETIME()
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GovernanceReportApproval_Report'
                 AND object_id = OBJECT_ID(N'app.GovernanceReportApproval'))
    CREATE INDEX IX_GovernanceReportApproval_Report
        ON app.GovernanceReportApproval (ReportId, SortOrder);
GO

-- The hub asks "what is waiting on me?", which reads this table by approver and status.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GovernanceReportApproval_Approver'
                 AND object_id = OBJECT_ID(N'app.GovernanceReportApproval'))
    CREATE INDEX IX_GovernanceReportApproval_Approver
        ON app.GovernanceReportApproval (ApproverUserId, ApprovalStatus)
        WHERE ApproverUserId IS NOT NULL;
GO

IF OBJECT_ID(N'app.GovernanceReportDistribution', N'U') IS NULL
BEGIN
    CREATE TABLE app.GovernanceReportDistribution (
        DistributionId  INT            IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_GovernanceReportDistribution PRIMARY KEY,
        ReportId        INT            NOT NULL
            CONSTRAINT FK_GovernanceReportDistribution_Report
            REFERENCES app.GovernanceReport (ReportId),
        StakeholderId   INT            NULL
            CONSTRAINT FK_GovernanceReportDistribution_Stakeholder
            REFERENCES app.Stakeholder (StakeholderId),
        [Name]          NVARCHAR(255)  NOT NULL,
        Title           NVARCHAR(255)  NULL,
        DateOfIssue     DATE           NULL,
        VersionLabel    NVARCHAR(20)   NULL,
        SortOrder       INT            NOT NULL
            CONSTRAINT DF_GovernanceReportDistribution_SortOrder DEFAULT 0,
        CreatedAtUtc    DATETIME2      NOT NULL
            CONSTRAINT DF_GovernanceReportDistribution_CreatedAtUtc DEFAULT SYSUTCDATETIME()
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_GovernanceReportDistribution_Report'
                 AND object_id = OBJECT_ID(N'app.GovernanceReportDistribution'))
    CREATE INDEX IX_GovernanceReportDistribution_Report
        ON app.GovernanceReportDistribution (ReportId, SortOrder);
GO
