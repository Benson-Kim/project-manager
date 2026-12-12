-- 119_prince2_quality_benefits_foar.sql — the quality register, the benefits register and the
-- follow-on actions a project hands over when it closes.
--   app.QualityRecord: one planned or completed quality check against a key deliverable. Result
--     carries the check from Planned through to Passed, Conditional or Off-Spec; an Off-Spec check
--     points at the issue raised for it, so the quality register and the issue register agree.
--     ApproverStakeholderId with ApprovalDate records the product approval the board asked for.
--   app.ProjectBenefit: a benefit the project is expected to deliver, optionally tied to the
--     objective it serves. The values are held as text because a benefit is measured in whatever
--     unit the business agreed — money, days saved, a percentage — and the measurement method says
--     how it is read.
--   app.FollowOnAction: work the project hands on at closure, optionally against the stage it came
--     out of or the issue that raised it.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.QualityRecord', N'U') IS NULL
BEGIN
    CREATE TABLE app.QualityRecord (
        QualityRecordId        INT            IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_QualityRecord PRIMARY KEY,
        ProjectId              INT            NOT NULL
            CONSTRAINT FK_QualityRecord_Project REFERENCES app.Project (ProjectId),
        KeyDeliverableId       INT            NOT NULL
            CONSTRAINT FK_QualityRecord_KeyDeliverable
            REFERENCES app.KeyDeliverable (KeyDeliverableId),
        StageId                INT            NULL
            CONSTRAINT FK_QualityRecord_Stage REFERENCES app.ProjectStage (StageId),
        QualityMethod          NVARCHAR(150)  NOT NULL,
        QualityCriteria        NVARCHAR(MAX)  NULL,
        PlannedDate            DATE           NULL,
        CompletedDate          DATE           NULL,
        ReviewerStakeholderId  INT            NULL
            CONSTRAINT FK_QualityRecord_Reviewer REFERENCES app.Stakeholder (StakeholderId),
        ApproverStakeholderId  INT            NULL
            CONSTRAINT FK_QualityRecord_Approver REFERENCES app.Stakeholder (StakeholderId),
        [Result]               NVARCHAR(30)   NOT NULL
            CONSTRAINT DF_QualityRecord_Result DEFAULT N'Planned'
            CONSTRAINT CK_QualityRecord_Result
            CHECK ([Result] IN (N'Planned', N'In Review', N'Passed', N'Conditional', N'Off-Spec')),
        ApprovalDate           DATE           NULL,
        ApprovalNotes          NVARCHAR(MAX)  NULL,
        OffSpecIssueId         INT            NULL
            CONSTRAINT FK_QualityRecord_OffSpecIssue REFERENCES app.RiskIssue (RiskIssueId),
        EvidenceAttachmentId   INT            NULL
            CONSTRAINT FK_QualityRecord_Evidence
            REFERENCES app.FileAttachment (FileAttachmentId),
        IsDeleted              BIT            NOT NULL
            CONSTRAINT DF_QualityRecord_IsDeleted DEFAULT 0,
        DeletedAtUtc           DATETIME2      NULL,
        DeletedBy              INT            NULL
            CONSTRAINT FK_QualityRecord_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc           DATETIME2      NOT NULL
            CONSTRAINT DF_QualityRecord_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy              INT            NOT NULL
            CONSTRAINT FK_QualityRecord_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc           DATETIME2      NULL,
        UpdatedBy              INT            NULL
            CONSTRAINT FK_QualityRecord_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer                 ROWVERSION     NOT NULL
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_QualityRecord_Project'
                 AND object_id = OBJECT_ID(N'app.QualityRecord'))
    CREATE INDEX IX_QualityRecord_Project
        ON app.QualityRecord (ProjectId) WHERE IsDeleted = 0;
GO

-- The Review of Products roll-up counts the checks of each product, so it reads by deliverable.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_QualityRecord_KeyDeliverable'
                 AND object_id = OBJECT_ID(N'app.QualityRecord'))
    CREATE INDEX IX_QualityRecord_KeyDeliverable
        ON app.QualityRecord (KeyDeliverableId) WHERE IsDeleted = 0;
GO

IF OBJECT_ID(N'app.ProjectBenefit', N'U') IS NULL
BEGIN
    CREATE TABLE app.ProjectBenefit (
        BenefitId             INT            IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_ProjectBenefit PRIMARY KEY,
        ProjectId             INT            NOT NULL
            CONSTRAINT FK_ProjectBenefit_Project REFERENCES app.Project (ProjectId),
        ObjectiveId           INT            NULL
            CONSTRAINT FK_ProjectBenefit_Objective REFERENCES app.Objective (ObjectiveId),
        Title                 NVARCHAR(255)  NOT NULL,
        Category              NVARCHAR(50)   NOT NULL
            CONSTRAINT DF_ProjectBenefit_Category DEFAULT N'Other'
            CONSTRAINT CK_ProjectBenefit_Category
            CHECK (Category IN (N'Financial', N'Operational', N'Strategic', N'Compliance',
                                N'Social', N'Other')),
        OwnerStakeholderId    INT            NULL
            CONSTRAINT FK_ProjectBenefit_Owner REFERENCES app.Stakeholder (StakeholderId),
        BaselineValue         NVARCHAR(255)  NULL,
        TargetValue           NVARCHAR(255)  NULL,
        AchievedToDate        NVARCHAR(255)  NULL,
        ResidualExpected      NVARCHAR(255)  NULL,
        NetBenefitNotes       NVARCHAR(MAX)  NULL,
        MeasurementMethod     NVARCHAR(MAX)  NULL,
        NextReviewDate        DATE           NULL,
        [Status]              NVARCHAR(30)   NOT NULL
            CONSTRAINT DF_ProjectBenefit_Status DEFAULT N'Planned'
            CONSTRAINT CK_ProjectBenefit_Status
            CHECK ([Status] IN (N'Planned', N'In Progress', N'Realized', N'Partially Realized',
                                N'Not Realized')),
        IsDeleted             BIT            NOT NULL
            CONSTRAINT DF_ProjectBenefit_IsDeleted DEFAULT 0,
        DeletedAtUtc          DATETIME2      NULL,
        DeletedBy             INT            NULL
            CONSTRAINT FK_ProjectBenefit_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc          DATETIME2      NOT NULL
            CONSTRAINT DF_ProjectBenefit_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy             INT            NOT NULL
            CONSTRAINT FK_ProjectBenefit_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc          DATETIME2      NULL,
        UpdatedBy             INT            NULL
            CONSTRAINT FK_ProjectBenefit_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer                ROWVERSION     NOT NULL
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ProjectBenefit_Project'
                 AND object_id = OBJECT_ID(N'app.ProjectBenefit'))
    CREATE INDEX IX_ProjectBenefit_Project
        ON app.ProjectBenefit (ProjectId) WHERE IsDeleted = 0;
GO

IF OBJECT_ID(N'app.FollowOnAction', N'U') IS NULL
BEGIN
    CREATE TABLE app.FollowOnAction (
        FollowOnActionId  INT            IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_FollowOnAction PRIMARY KEY,
        ProjectId         INT            NOT NULL
            CONSTRAINT FK_FollowOnAction_Project REFERENCES app.Project (ProjectId),
        StageId           INT            NULL
            CONSTRAINT FK_FollowOnAction_Stage REFERENCES app.ProjectStage (StageId),
        RiskIssueId       INT            NULL
            CONSTRAINT FK_FollowOnAction_RiskIssue REFERENCES app.RiskIssue (RiskIssueId),
        Title             NVARCHAR(255)  NOT NULL,
        [Description]     NVARCHAR(MAX)  NULL,
        AssignedOwner     NVARCHAR(255)  NULL,
        TargetDate        DATE           NULL,
        [Status]          NVARCHAR(30)   NOT NULL
            CONSTRAINT DF_FollowOnAction_Status DEFAULT N'Open'
            CONSTRAINT CK_FollowOnAction_Status
            CHECK ([Status] IN (N'Open', N'Assigned', N'Completed')),
        HandoverNotes     NVARCHAR(MAX)  NULL,
        IsDeleted         BIT            NOT NULL
            CONSTRAINT DF_FollowOnAction_IsDeleted DEFAULT 0,
        DeletedAtUtc      DATETIME2      NULL,
        DeletedBy         INT            NULL
            CONSTRAINT FK_FollowOnAction_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc      DATETIME2      NOT NULL
            CONSTRAINT DF_FollowOnAction_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy         INT            NOT NULL
            CONSTRAINT FK_FollowOnAction_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc      DATETIME2      NULL,
        UpdatedBy         INT            NULL
            CONSTRAINT FK_FollowOnAction_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer            ROWVERSION     NOT NULL
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_FollowOnAction_Project'
                 AND object_id = OBJECT_ID(N'app.FollowOnAction'))
    CREATE INDEX IX_FollowOnAction_Project
        ON app.FollowOnAction (ProjectId) WHERE IsDeleted = 0;
GO

-- An issue is handed on when a follow-on action carries it, so the closure check reads by issue.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_FollowOnAction_RiskIssue'
                 AND object_id = OBJECT_ID(N'app.FollowOnAction'))
    CREATE INDEX IX_FollowOnAction_RiskIssue
        ON app.FollowOnAction (RiskIssueId) WHERE IsDeleted = 0 AND RiskIssueId IS NOT NULL;
GO
