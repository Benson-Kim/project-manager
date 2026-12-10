-- 117_prince2_stages_tolerances.sql — management stages and the six tolerances behind them.
--   app.ProjectStage: the stages a PRINCE2 project is managed in. StageNumber orders them within
--     a project and is unique among the live rows, so a deleted stage frees its number again.
--     GateDecisionId points at the decision the board recorded when it authorised the stage, so
--     the authorisation lives in the decision log the project already keeps.
--   app.Tolerance: one set of tolerances, held either against a stage, against a work package
--     (a key deliverable) or against the project as a whole when both are NULL. Time and cost are
--     figures the evaluator reads; scope, quality, risk and benefit are the words the board agreed,
--     with ManualStatus as the board's own reading of them.
--   app.KeyDeliverable gains the work package fields: which stage the item belongs to, what kind of
--     node it is, who manages the team doing it, how often they report, the constraints the work
--     package carries and when it was authorised. All nullable, so an existing plan is unchanged.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.ProjectStage', N'U') IS NULL
BEGIN
    CREATE TABLE app.ProjectStage (
        StageId            INT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_ProjectStage PRIMARY KEY,
        ProjectId          INT            NOT NULL
            CONSTRAINT FK_ProjectStage_Project REFERENCES app.Project (ProjectId),
        StageNumber        INT            NOT NULL,
        [Name]             NVARCHAR(200)  NOT NULL,
        StageKind          NVARCHAR(20)   NOT NULL
            CONSTRAINT DF_ProjectStage_Kind DEFAULT N'Delivery'
            CONSTRAINT CK_ProjectStage_Kind
            CHECK (StageKind IN (N'Initiation', N'Delivery', N'Closure')),
        [Status]           NVARCHAR(30)   NOT NULL
            CONSTRAINT DF_ProjectStage_Status DEFAULT N'Planned'
            CONSTRAINT CK_ProjectStage_Status
            CHECK ([Status] IN (N'Planned', N'Authorized', N'In Progress', N'In Exception',
                                N'Completed', N'Closed')),
        PlannedStart       DATE           NULL,
        PlannedEnd         DATE           NULL,
        ActualStart        DATE           NULL,
        ActualEnd          DATE           NULL,
        BaselineBudget     DECIMAL(19,2)  NULL,
        Objectives         NVARCHAR(MAX)  NULL,
        GateDecisionId     INT            NULL
            CONSTRAINT FK_ProjectStage_GateDecision REFERENCES app.Decision (DecisionId),
        AuthorizedByUserId INT            NULL
            CONSTRAINT FK_ProjectStage_AuthorizedBy REFERENCES auth.[User] (UserId),
        AuthorizedAtUtc    DATETIME2      NULL,
        IsDeleted          BIT            NOT NULL
            CONSTRAINT DF_ProjectStage_IsDeleted DEFAULT 0,
        DeletedAtUtc       DATETIME2      NULL,
        DeletedBy          INT            NULL
            CONSTRAINT FK_ProjectStage_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc       DATETIME2      NOT NULL
            CONSTRAINT DF_ProjectStage_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy          INT            NOT NULL
            CONSTRAINT FK_ProjectStage_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc       DATETIME2      NULL,
        UpdatedBy          INT            NULL
            CONSTRAINT FK_ProjectStage_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer             ROWVERSION     NOT NULL
    );
END;
GO

-- Filtered, so a deleted stage's number can be taken again by the stage that replaces it.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_ProjectStage_Project_Number'
                 AND object_id = OBJECT_ID(N'app.ProjectStage'))
    CREATE UNIQUE INDEX UX_ProjectStage_Project_Number
        ON app.ProjectStage (ProjectId, StageNumber) WHERE IsDeleted = 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_ProjectStage_Project'
                 AND object_id = OBJECT_ID(N'app.ProjectStage'))
    CREATE INDEX IX_ProjectStage_Project ON app.ProjectStage (ProjectId, IsDeleted, StageNumber);
GO

IF OBJECT_ID(N'app.Tolerance', N'U') IS NULL
BEGIN
    CREATE TABLE app.Tolerance (
        ToleranceId       INT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_Tolerance PRIMARY KEY,
        ProjectId         INT            NOT NULL
            CONSTRAINT FK_Tolerance_Project REFERENCES app.Project (ProjectId),
        -- Both NULL is the project's own tolerance; one of them names the level it sits at.
        StageId           INT            NULL
            CONSTRAINT FK_Tolerance_Stage REFERENCES app.ProjectStage (StageId),
        KeyDeliverableId  INT            NULL
            CONSTRAINT FK_Tolerance_KeyDeliverable REFERENCES app.KeyDeliverable (KeyDeliverableId),
        TimePlusDays      INT            NULL,
        TimeMinusDays     INT            NULL,
        CostPlusPct       DECIMAL(5,2)   NULL,
        CostMinusPct      DECIMAL(5,2)   NULL,
        CostPlusAmount    DECIMAL(19,2)  NULL,
        CostMinusAmount   DECIMAL(19,2)  NULL,
        ScopeTolerance    NVARCHAR(1000) NULL,
        QualityTolerance  NVARCHAR(1000) NULL,
        RiskTolerance     NVARCHAR(1000) NULL,
        BenefitTolerance  NVARCHAR(1000) NULL,
        -- The board's own reading, for the tolerances that are words rather than figures.
        ManualStatus      NVARCHAR(20)   NULL
            CONSTRAINT CK_Tolerance_ManualStatus
            CHECK (ManualStatus IS NULL OR ManualStatus IN (N'Green', N'Amber', N'Red')),
        StatusNotes       NVARCHAR(MAX)  NULL,
        IsDeleted         BIT            NOT NULL
            CONSTRAINT DF_Tolerance_IsDeleted DEFAULT 0,
        DeletedAtUtc      DATETIME2      NULL,
        DeletedBy         INT            NULL
            CONSTRAINT FK_Tolerance_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc      DATETIME2      NOT NULL
            CONSTRAINT DF_Tolerance_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy         INT            NOT NULL
            CONSTRAINT FK_Tolerance_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc      DATETIME2      NULL,
        UpdatedBy         INT            NULL
            CONSTRAINT FK_Tolerance_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer            ROWVERSION     NOT NULL,
        CONSTRAINT CK_Tolerance_Scope
            CHECK (NOT (StageId IS NOT NULL AND KeyDeliverableId IS NOT NULL))
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Tolerance_Project'
                 AND object_id = OBJECT_ID(N'app.Tolerance'))
    CREATE INDEX IX_Tolerance_Project
        ON app.Tolerance (ProjectId, IsDeleted, StageId, KeyDeliverableId);
GO

IF COL_LENGTH(N'app.KeyDeliverable', N'StageId') IS NULL
    ALTER TABLE app.KeyDeliverable ADD StageId INT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_KeyDeliverable_Stage')
    ALTER TABLE app.KeyDeliverable ADD CONSTRAINT FK_KeyDeliverable_Stage
        FOREIGN KEY (StageId) REFERENCES app.ProjectStage (StageId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_KeyDeliverable_Stage'
                 AND object_id = OBJECT_ID(N'app.KeyDeliverable'))
    CREATE INDEX IX_KeyDeliverable_Stage ON app.KeyDeliverable (StageId, IsDeleted)
        WHERE StageId IS NOT NULL;
GO

IF COL_LENGTH(N'app.KeyDeliverable', N'NodeKind') IS NULL
    ALTER TABLE app.KeyDeliverable ADD NodeKind NVARCHAR(20) NOT NULL
        CONSTRAINT DF_KeyDeliverable_NodeKind DEFAULT N'Deliverable';
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_KeyDeliverable_NodeKind'
                 AND parent_object_id = OBJECT_ID(N'app.KeyDeliverable'))
    ALTER TABLE app.KeyDeliverable ADD CONSTRAINT CK_KeyDeliverable_NodeKind
        CHECK (NodeKind IN (N'Stage', N'WorkPackage', N'Product', N'Deliverable'));
GO

IF COL_LENGTH(N'app.KeyDeliverable', N'TeamManagerStakeholderId') IS NULL
    ALTER TABLE app.KeyDeliverable ADD TeamManagerStakeholderId INT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_KeyDeliverable_TeamManager')
    ALTER TABLE app.KeyDeliverable ADD CONSTRAINT FK_KeyDeliverable_TeamManager
        FOREIGN KEY (TeamManagerStakeholderId) REFERENCES app.Stakeholder (StakeholderId);
GO

IF COL_LENGTH(N'app.KeyDeliverable', N'ReportingFrequency') IS NULL
    ALTER TABLE app.KeyDeliverable ADD ReportingFrequency NVARCHAR(50) NULL;
GO
IF COL_LENGTH(N'app.KeyDeliverable', N'WorkPackageConstraints') IS NULL
    ALTER TABLE app.KeyDeliverable ADD WorkPackageConstraints NVARCHAR(MAX) NULL;
GO
IF COL_LENGTH(N'app.KeyDeliverable', N'WorkPackageAuthorizedAtUtc') IS NULL
    ALTER TABLE app.KeyDeliverable ADD WorkPackageAuthorizedAtUtc DATETIME2 NULL;
GO
