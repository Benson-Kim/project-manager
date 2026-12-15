-- 136_pmo_calendar_feeds_escalations.sql — calendar subscription links and escalation alerts (ADR-0091):
--   1. app.ProjectCalendarFeedToken: one subscription link a user made for one project's calendar.
--      Only the SHA-256 hash of the link's secret is kept, never the secret; a revoked link stays as
--      history. It is not app.CalendarFeedToken (migration 115), which is a person's own link to
--      their to-dos across projects.
--   2. app.EscalationRule: per project, whether one kind of escalation is on and its threshold
--      (days before or after a date, or a percentage of the budget). A project with no row for a
--      kind uses the kind's default.
--   3. app.EscalationAlert: one alert raised for one record to one recipient. The unique key
--      (rule, record, dedupe key, recipient) makes a repeated evaluation raise nothing new.
-- Stage tolerance is watched by the stage_outside_tolerance kind, which migration 144 adds.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

-- ---------------------------------------------------------------------------
-- 1. app.ProjectCalendarFeedToken
-- ---------------------------------------------------------------------------
IF OBJECT_ID(N'app.ProjectCalendarFeedToken', N'U') IS NULL
BEGIN
    CREATE TABLE app.ProjectCalendarFeedToken (
        CalendarFeedTokenId INT           IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_ProjectCalendarFeedToken PRIMARY KEY,
        UserId              INT           NOT NULL
            CONSTRAINT FK_ProjectCalendarFeedToken_User REFERENCES auth.[User] (UserId),
        ProjectId           INT           NOT NULL
            CONSTRAINT FK_ProjectCalendarFeedToken_Project REFERENCES app.Project (ProjectId),
        TokenHash           BINARY(32)    NOT NULL
            CONSTRAINT UQ_ProjectCalendarFeedToken_TokenHash UNIQUE,
        Label               NVARCHAR(100) NULL,
        CreatedAtUtc        DATETIME2     NOT NULL
            CONSTRAINT DF_ProjectCalendarFeedToken_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        LastUsedAtUtc       DATETIME2     NULL,
        RevokedAtUtc        DATETIME2     NULL
    );
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_ProjectCalendarFeedToken_User' AND object_id = OBJECT_ID(N'app.ProjectCalendarFeedToken')
)
BEGIN
    CREATE INDEX IX_ProjectCalendarFeedToken_User
        ON app.ProjectCalendarFeedToken (UserId, ProjectId)
        INCLUDE (RevokedAtUtc);
END;
GO

-- ---------------------------------------------------------------------------
-- 2. app.EscalationRule
-- ---------------------------------------------------------------------------
IF OBJECT_ID(N'app.EscalationRule', N'U') IS NULL
BEGIN
    CREATE TABLE app.EscalationRule (
        EscalationRuleId INT           IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_EscalationRule PRIMARY KEY,
        ProjectId        INT           NOT NULL
            CONSTRAINT FK_EscalationRule_Project REFERENCES app.Project (ProjectId),
        RuleKind         NVARCHAR(40)  NOT NULL,
        IsEnabled        BIT           NOT NULL
            CONSTRAINT DF_EscalationRule_IsEnabled DEFAULT 1,
        ThresholdDays    INT           NULL,
        ThresholdPct     DECIMAL(5, 2) NULL,
        CreatedAtUtc     DATETIME2     NOT NULL
            CONSTRAINT DF_EscalationRule_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy        INT           NOT NULL
            CONSTRAINT FK_EscalationRule_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc     DATETIME2     NULL,
        UpdatedBy        INT           NULL
            CONSTRAINT FK_EscalationRule_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer           ROWVERSION    NOT NULL,
        CONSTRAINT UX_EscalationRule_ProjectKind UNIQUE (ProjectId, RuleKind),
        CONSTRAINT CK_EscalationRule_RuleKind CHECK (RuleKind IN (
            N'milestone_overdue', N'deliverable_due_soon', N'supplier_contract_expiring',
            N'budget_threshold', N'meeting_action_overdue', N'risk_overdue', N'board_card_overdue')),
        CONSTRAINT CK_EscalationRule_ThresholdDays CHECK (ThresholdDays IS NULL OR ThresholdDays BETWEEN 0 AND 365),
        CONSTRAINT CK_EscalationRule_ThresholdPct CHECK (ThresholdPct IS NULL OR ThresholdPct BETWEEN 1 AND 999.99)
    );
END;
GO

-- ---------------------------------------------------------------------------
-- 3. app.EscalationAlert
-- ---------------------------------------------------------------------------
IF OBJECT_ID(N'app.EscalationAlert', N'U') IS NULL
BEGIN
    CREATE TABLE app.EscalationAlert (
        EscalationAlertId BIGINT        IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_EscalationAlert PRIMARY KEY,
        EscalationRuleId  INT           NOT NULL
            CONSTRAINT FK_EscalationAlert_Rule REFERENCES app.EscalationRule (EscalationRuleId),
        ProjectId         INT           NOT NULL
            CONSTRAINT FK_EscalationAlert_Project REFERENCES app.Project (ProjectId),
        RecipientUserId   INT           NOT NULL
            CONSTRAINT FK_EscalationAlert_Recipient REFERENCES auth.[User] (UserId),
        EntityName        NVARCHAR(50)  NOT NULL,
        EntityId          INT           NOT NULL,
        DedupeKey         NVARCHAR(100) NOT NULL,
        Title             NVARCHAR(300) NOT NULL,
        RaisedAtUtc       DATETIME2     NOT NULL
            CONSTRAINT DF_EscalationAlert_RaisedAtUtc DEFAULT SYSUTCDATETIME(),
        DismissedAtUtc    DATETIME2     NULL,
        CONSTRAINT UX_EscalationAlert_Dedupe UNIQUE (EscalationRuleId, EntityName, EntityId, DedupeKey, RecipientUserId)
    );
END;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_EscalationAlert_Recipient' AND object_id = OBJECT_ID(N'app.EscalationAlert')
)
BEGIN
    CREATE INDEX IX_EscalationAlert_Recipient
        ON app.EscalationAlert (RecipientUserId, DismissedAtUtc)
        INCLUDE (ProjectId, EscalationRuleId, RaisedAtUtc);
END;
GO
