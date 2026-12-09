-- 120_prince2_lessons.sql — the lessons log: what a project learned, while it is learning it.
--   app.Lesson: one lesson raised against a project and, where it belongs to one, a stage. A
--     lesson records the event, the effect it had, what caused or triggered it, whether anything
--     warned of it early, and the recommendation that follows — the five columns the Lessons
--     Report asks for. Polarity says whether the lesson is something to repeat or something to
--     avoid, and Audience says who needs to hear it, so the organisation can read across projects.
--     IdentifiedAsRisk with RiskIssueId answers the report's "was this identified as a risk?"
--     column and, when it was, points at the register entry that saw it coming.
--     ActionStatus carries the recommendation from Open through to Embedded or Closed.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.Lesson', N'U') IS NULL
BEGIN
    CREATE TABLE app.Lesson (
        LessonId          INT            IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_Lesson PRIMARY KEY,
        ProjectId         INT            NOT NULL
            CONSTRAINT FK_Lesson_Project REFERENCES app.Project (ProjectId),
        StageId           INT            NULL
            CONSTRAINT FK_Lesson_Stage REFERENCES app.ProjectStage (StageId),
        DateLogged        DATE           NOT NULL,
        LoggedBy          NVARCHAR(255)  NOT NULL,
        Audience          NVARCHAR(30)   NOT NULL
            CONSTRAINT DF_Lesson_Audience DEFAULT N'Project'
            CONSTRAINT CK_Lesson_Audience
            CHECK (Audience IN (N'Project', N'User', N'Supplier', N'Corporate', N'Programme')),
        Polarity          NVARCHAR(20)   NOT NULL
            CONSTRAINT DF_Lesson_Polarity DEFAULT N'Negative'
            CONSTRAINT CK_Lesson_Polarity
            CHECK (Polarity IN (N'Positive', N'Negative')),
        EventText         NVARCHAR(MAX)  NOT NULL,
        EffectText        NVARCHAR(MAX)  NULL,
        CausesTrigger     NVARCHAR(MAX)  NULL,
        EarlyWarnings     NVARCHAR(MAX)  NULL,
        IdentifiedAsRisk  BIT            NOT NULL
            CONSTRAINT DF_Lesson_IdentifiedAsRisk DEFAULT 0,
        RiskIssueId       INT            NULL
            CONSTRAINT FK_Lesson_RiskIssue REFERENCES app.RiskIssue (RiskIssueId),
        Recommendations   NVARCHAR(MAX)  NOT NULL,
        ActionOwner       NVARCHAR(255)  NULL,
        ActionStatus      NVARCHAR(30)   NOT NULL
            CONSTRAINT DF_Lesson_ActionStatus DEFAULT N'Open'
            CONSTRAINT CK_Lesson_ActionStatus
            CHECK (ActionStatus IN (N'Open', N'In Progress', N'Embedded', N'Closed')),
        IsDeleted         BIT            NOT NULL
            CONSTRAINT DF_Lesson_IsDeleted DEFAULT 0,
        DeletedAtUtc      DATETIME2      NULL,
        DeletedBy         INT            NULL
            CONSTRAINT FK_Lesson_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc      DATETIME2      NOT NULL
            CONSTRAINT DF_Lesson_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy         INT            NOT NULL
            CONSTRAINT FK_Lesson_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc      DATETIME2      NULL,
        UpdatedBy         INT            NULL
            CONSTRAINT FK_Lesson_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer            ROWVERSION     NOT NULL
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Lesson_Project'
                 AND object_id = OBJECT_ID(N'app.Lesson'))
    CREATE INDEX IX_Lesson_Project
        ON app.Lesson (ProjectId) WHERE IsDeleted = 0;
GO

-- The lessons library reads newest first across every project the actor can see.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Lesson_DateLogged'
                 AND object_id = OBJECT_ID(N'app.Lesson'))
    CREATE INDEX IX_Lesson_DateLogged
        ON app.Lesson (DateLogged DESC) WHERE IsDeleted = 0;
GO
