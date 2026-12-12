-- 133_pmo_people_assignment_spine.sql — the person directory and the assignment index (ADR-0083).
--   1. app.Person: one row per human known to this deployment, with or without a sign-in.
--      UserId links an account (at most one person per account); Email is unique among live
--      people. Nothing reads this table to decide access: that stays app.ProjectAssignee.UserId +
--      AccessLevel (ADR-0021).
--   2. app.Assignment: one live row per person per assigned record, written only by
--      internal.usp_Assignment_Set inside the record's own write transaction. Status is the
--      record's state reduced to Open, OnHold or Done; EffortHours is this person's share.
--   3. Backfill: one person per account. Linking project members and stakeholders to people needs
--      their PersonId columns, so it runs in 131 where those columns are added.
-- Additive and idempotent: safe to re-run.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.Person', N'U') IS NULL
BEGIN
    CREATE TABLE app.Person (
        PersonId           INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Person PRIMARY KEY,
        DisplayName        NVARCHAR(200)     NOT NULL,
        Email              NVARCHAR(320)     NULL,
        UserId             INT               NULL CONSTRAINT FK_Person_User REFERENCES auth.[User] (UserId),
        IsActive           BIT               NOT NULL CONSTRAINT DF_Person_IsActive DEFAULT 1,
        IsExternal         BIT               NOT NULL CONSTRAINT DF_Person_IsExternal DEFAULT 0,
        RoleTitle          NVARCHAR(100)     NULL,
        Department         NVARCHAR(100)     NULL,
        DefaultWeeklyHours DECIMAL(5, 2)     NOT NULL CONSTRAINT DF_Person_DefaultWeeklyHours DEFAULT 40.00,
        DefaultHourlyRate  DECIMAL(12, 2)    NULL,
        IsDeleted          BIT               NOT NULL CONSTRAINT DF_Person_IsDeleted DEFAULT 0,
        DeletedAtUtc       DATETIME2         NULL,
        DeletedBy          INT               NULL,
        CreatedAtUtc       DATETIME2         NOT NULL CONSTRAINT DF_Person_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy          INT               NOT NULL,
        UpdatedAtUtc       DATETIME2         NULL,
        UpdatedBy          INT               NULL,
        RowVer             ROWVERSION        NOT NULL,
        CONSTRAINT CK_Person_DisplayName CHECK (LEN(LTRIM(RTRIM(DisplayName))) > 0),
        CONSTRAINT CK_Person_DefaultWeeklyHours CHECK (DefaultWeeklyHours BETWEEN 0 AND 168),
        CONSTRAINT CK_Person_DefaultHourlyRate CHECK (DefaultHourlyRate IS NULL OR DefaultHourlyRate >= 0)
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Person_Email' AND object_id = OBJECT_ID(N'app.Person'))
    CREATE UNIQUE INDEX UX_Person_Email ON app.Person (Email)
        WHERE IsDeleted = 0 AND Email IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Person_UserId' AND object_id = OBJECT_ID(N'app.Person'))
    CREATE UNIQUE INDEX UX_Person_UserId ON app.Person (UserId)
        WHERE IsDeleted = 0 AND UserId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Person_DisplayName' AND object_id = OBJECT_ID(N'app.Person'))
    CREATE INDEX IX_Person_DisplayName ON app.Person (DisplayName)
        INCLUDE (Email, UserId, IsActive, IsExternal)
        WHERE IsDeleted = 0;
GO

IF OBJECT_ID(N'app.Assignment', N'U') IS NULL
BEGIN
    CREATE TABLE app.Assignment (
        AssignmentId  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Assignment PRIMARY KEY,
        PersonId      INT               NOT NULL CONSTRAINT FK_Assignment_Person REFERENCES app.Person (PersonId),
        ProjectId     INT               NULL CONSTRAINT FK_Assignment_Project REFERENCES app.Project (ProjectId),
        EntityName    NVARCHAR(100)     NOT NULL,
        EntityId      INT               NOT NULL,
        WorkTitle     NVARCHAR(300)     NOT NULL,
        DueDate       DATE              NULL,
        [Status]      NVARCHAR(20)      NOT NULL CONSTRAINT DF_Assignment_Status DEFAULT N'Open',
        EffortHours   DECIMAL(9, 2)     NULL,
        AllocationPct DECIMAL(5, 2)     NULL,
        IsDeleted     BIT               NOT NULL CONSTRAINT DF_Assignment_IsDeleted DEFAULT 0,
        DeletedAtUtc  DATETIME2         NULL,
        DeletedBy     INT               NULL,
        CreatedAtUtc  DATETIME2         NOT NULL CONSTRAINT DF_Assignment_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy     INT               NOT NULL,
        UpdatedAtUtc  DATETIME2         NULL,
        UpdatedBy     INT               NULL,
        RowVer        ROWVERSION        NOT NULL,
        CONSTRAINT CK_Assignment_Status CHECK ([Status] IN (N'Open', N'OnHold', N'Done')),
        CONSTRAINT CK_Assignment_EffortHours CHECK (EffortHours IS NULL OR EffortHours >= 0),
        CONSTRAINT CK_Assignment_AllocationPct CHECK (AllocationPct IS NULL OR AllocationPct BETWEEN 0 AND 100),
        CONSTRAINT CK_Assignment_WorkTitle CHECK (LEN(LTRIM(RTRIM(WorkTitle))) > 0)
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Assignment_Entity_Person' AND object_id = OBJECT_ID(N'app.Assignment'))
    CREATE UNIQUE INDEX UX_Assignment_Entity_Person ON app.Assignment (EntityName, EntityId, PersonId)
        WHERE IsDeleted = 0;
GO

-- "My work" and the workload view read one person's open rows by due date.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Assignment_Person' AND object_id = OBJECT_ID(N'app.Assignment'))
    CREATE INDEX IX_Assignment_Person ON app.Assignment (PersonId, [Status], DueDate)
        INCLUDE (ProjectId, EntityName, EntityId, EffortHours)
        WHERE IsDeleted = 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Assignment_Project' AND object_id = OBJECT_ID(N'app.Assignment'))
    CREATE INDEX IX_Assignment_Project ON app.Assignment (ProjectId, EntityName, EntityId)
        INCLUDE (PersonId, [Status])
        WHERE IsDeleted = 0;
GO

-- One person per account. An email shared by two accounts identifies neither, so it is left off
-- both people rather than given to whichever came first.
DECLARE @SharedEmails INT =
    (SELECT COUNT(*) FROM (
        SELECT LTRIM(RTRIM(u.Email)) AS Email
        FROM auth.[User] AS u
        WHERE u.IsDeleted = 0 AND NULLIF(LTRIM(RTRIM(u.Email)), N'') IS NOT NULL
        GROUP BY LTRIM(RTRIM(u.Email))
        HAVING COUNT(*) > 1) AS d);

INSERT INTO app.Person (DisplayName, Email, UserId, IsActive, CreatedBy)
SELECT LEFT(COALESCE(NULLIF(LTRIM(RTRIM(u.DisplayName)), N''), u.Username), 200),
       CASE WHEN (SELECT COUNT(*) FROM auth.[User] AS o
                  WHERE o.IsDeleted = 0 AND LTRIM(RTRIM(o.Email)) = LTRIM(RTRIM(u.Email))) = 1
                 AND NOT EXISTS (SELECT 1 FROM app.Person AS e
                                 WHERE e.IsDeleted = 0 AND e.Email = LTRIM(RTRIM(u.Email)))
            THEN NULLIF(LTRIM(RTRIM(u.Email)), N'') END,
       u.UserId,
       u.IsActive,
       u.UserId
FROM auth.[User] AS u
WHERE u.IsDeleted = 0
  AND NOT EXISTS (SELECT 1 FROM app.Person AS p WHERE p.UserId = u.UserId AND p.IsDeleted = 0);

DECLARE @Accounts INT = @@ROWCOUNT;
PRINT CONCAT(N'130: people created from accounts: ', @Accounts,
             N'; emails shared by more than one account, left off: ', @SharedEmails);
GO
