-- 114_person_and_time_off.sql — ADR-0089: the people directory (the first part of ADR-0083) and
-- anyone's time off as a third scope of app.NonWorkingDay.
-- Columns and tables first: a constraint cannot name a column that does not exist yet.
USE ProjectManager;
GO

-- 1. app.Person: a person need not have an account; an account has exactly one person.
IF OBJECT_ID(N'app.Person', N'U') IS NULL
BEGIN
    CREATE TABLE app.Person (
        PersonId     INT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_Person PRIMARY KEY,
        DisplayName  NVARCHAR(255) NOT NULL
            CONSTRAINT CK_Person_DisplayName CHECK (LEN(LTRIM(RTRIM(DisplayName))) > 0),
        Email        NVARCHAR(255) NULL,
        UserId       INT           NULL
            CONSTRAINT FK_Person_User REFERENCES auth.[User] (UserId),
        IsActive     BIT           NOT NULL CONSTRAINT DF_Person_IsActive DEFAULT 1,
        IsDeleted    BIT           NOT NULL CONSTRAINT DF_Person_IsDeleted DEFAULT 0,
        DeletedAtUtc DATETIME2     NULL,
        DeletedBy    INT           NULL
            CONSTRAINT FK_Person_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc DATETIME2     NOT NULL CONSTRAINT DF_Person_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy    INT           NOT NULL
            CONSTRAINT FK_Person_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc DATETIME2     NULL,
        UpdatedBy    INT           NULL
            CONSTRAINT FK_Person_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer       ROWVERSION    NOT NULL
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Person_UserId')
    CREATE UNIQUE INDEX UX_Person_UserId ON app.Person (UserId)
        WHERE UserId IS NOT NULL AND IsDeleted = 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Person_Email')
    CREATE UNIQUE INDEX UX_Person_Email ON app.Person (Email)
        WHERE Email IS NOT NULL AND IsDeleted = 0;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Person_DisplayName')
    CREATE INDEX IX_Person_DisplayName ON app.Person (DisplayName)
        INCLUDE (UserId, IsActive) WHERE IsDeleted = 0;
GO

-- Every live account gets its person (usp_User_Create keeps this true from now on).
INSERT INTO app.Person (DisplayName, Email, UserId, IsActive, CreatedBy)
SELECT COALESCE(NULLIF(LTRIM(RTRIM(u.DisplayName)), N''), u.Username),
       CASE WHEN u.Email IS NULL
                 OR EXISTS (SELECT 1 FROM auth.[User] o
                            WHERE o.Email = u.Email AND o.UserId <> u.UserId AND o.IsDeleted = 0)
                 OR EXISTS (SELECT 1 FROM app.Person p WHERE p.Email = u.Email AND p.IsDeleted = 0)
            THEN NULL ELSE u.Email END,
       u.UserId, u.IsActive, u.UserId
FROM auth.[User] u
WHERE u.IsDeleted = 0
  AND NOT EXISTS (SELECT 1 FROM app.Person p WHERE p.UserId = u.UserId AND p.IsDeleted = 0);
GO

-- 2. app.NonWorkingDay: a person's days, and the kinds sick and training.
IF COL_LENGTH(N'app.NonWorkingDay', N'PersonId') IS NULL
    ALTER TABLE app.NonWorkingDay ADD PersonId INT NULL
        CONSTRAINT FK_NonWorkingDay_Person REFERENCES app.Person (PersonId);
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_NonWorkingDay_DayKind')
    ALTER TABLE app.NonWorkingDay DROP CONSTRAINT CK_NonWorkingDay_DayKind;
GO
ALTER TABLE app.NonWorkingDay ADD CONSTRAINT CK_NonWorkingDay_DayKind
    CHECK (DayKind IN (N'vacation', N'holiday', N'off', N'sick', N'training'));
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_NonWorkingDay_Icon')
    ALTER TABLE app.NonWorkingDay DROP CONSTRAINT CK_NonWorkingDay_Icon;
GO
ALTER TABLE app.NonWorkingDay ADD CONSTRAINT CK_NonWorkingDay_Icon
    CHECK (Icon IN (N'sun', N'palm-tree', N'tent', N'beach-umbrella', N'aeroplane', N'suitcase',
                    N'thermometer', N'books'));
GO

-- A holiday is no one's; one's own days carry the account; a person's days carry the person.
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_NonWorkingDay_Scope')
    ALTER TABLE app.NonWorkingDay DROP CONSTRAINT CK_NonWorkingDay_Scope;
GO
ALTER TABLE app.NonWorkingDay ADD CONSTRAINT CK_NonWorkingDay_Scope CHECK (
    (DayKind = N'holiday' AND UserId IS NULL AND PersonId IS NULL)
    OR (DayKind <> N'holiday' AND UserId IS NOT NULL AND PersonId IS NULL)
    OR (DayKind <> N'holiday' AND UserId IS NULL AND PersonId IS NOT NULL)
);
GO

-- The holiday index read "UserId IS NULL", which a person's day now also is.
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_NonWorkingDay_Holiday_Date'
           AND object_id = OBJECT_ID(N'app.NonWorkingDay')
           AND filter_definition NOT LIKE N'%PersonId%')
    DROP INDEX UX_NonWorkingDay_Holiday_Date ON app.NonWorkingDay;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_NonWorkingDay_Holiday_Date')
    CREATE UNIQUE INDEX UX_NonWorkingDay_Holiday_Date
        ON app.NonWorkingDay ([Date])
        WHERE IsDeleted = 0 AND UserId IS NULL AND PersonId IS NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_NonWorkingDay_Person_Date')
    CREATE UNIQUE INDEX UX_NonWorkingDay_Person_Date
        ON app.NonWorkingDay (PersonId, [Date])
        WHERE IsDeleted = 0 AND PersonId IS NOT NULL;
GO

-- 3. app.TodoItem: the person a to-do is for, with the typed name kept as the fallback.
IF COL_LENGTH(N'app.TodoItem', N'AssigneePersonId') IS NULL
    ALTER TABLE app.TodoItem ADD AssigneePersonId INT NULL
        CONSTRAINT FK_TodoItem_AssigneePerson REFERENCES app.Person (PersonId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_TodoItem_AssigneePersonId')
    CREATE INDEX IX_TodoItem_AssigneePersonId ON app.TodoItem (AssigneePersonId)
        WHERE AssigneePersonId IS NOT NULL AND IsDeleted = 0;
GO

-- One-off: a typed name that equals exactly one person's name links to that person.
UPDATE t
SET AssigneePersonId = m.PersonId
FROM app.TodoItem t
CROSS APPLY (
    SELECT MIN(p.PersonId) AS PersonId, COUNT(*) AS Matches
    FROM app.Person p
    WHERE p.IsDeleted = 0 AND p.DisplayName = LTRIM(RTRIM(t.Assignee))
) m
WHERE t.AssigneePersonId IS NULL
  AND t.Assignee IS NOT NULL
  AND m.Matches = 1;
GO
