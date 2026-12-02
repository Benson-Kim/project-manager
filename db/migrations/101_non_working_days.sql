-- 101_non_working_days.sql — app.NonWorkingDay: the days the calendar marks as not worked.
-- Two scopes in one table, kept apart by CK_NonWorkingDay_Scope:
--   * a statutory holiday has no owner and belongs to no project: it is set once and everyone
--     sees it on every project's calendar;
--   * a vacation day or a day off belongs to one person and only that person sees it.
-- Additive and idempotent.
USE ProjectManager;
GO

IF OBJECT_ID(N'app.NonWorkingDay', N'U') IS NULL
BEGIN
    CREATE TABLE app.NonWorkingDay (
        NonWorkingDayId INT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_NonWorkingDay PRIMARY KEY,
        UserId          INT           NULL
            CONSTRAINT FK_NonWorkingDay_User REFERENCES auth.[User] (UserId),
        [Date]          DATE          NOT NULL,
        DayKind         NVARCHAR(20)  NOT NULL
            CONSTRAINT CK_NonWorkingDay_DayKind CHECK (DayKind IN (N'vacation', N'holiday', N'off')),
        Icon            NVARCHAR(20)  NOT NULL
            CONSTRAINT DF_NonWorkingDay_Icon DEFAULT N'beach-umbrella'
            CONSTRAINT CK_NonWorkingDay_Icon CHECK (
                Icon IN (N'sun', N'palm-tree', N'tent', N'beach-umbrella', N'aeroplane', N'suitcase')
            ),
        Note            NVARCHAR(120) NULL,
        IsDeleted       BIT           NOT NULL
            CONSTRAINT DF_NonWorkingDay_IsDeleted DEFAULT 0,
        DeletedAtUtc    DATETIME2     NULL,
        DeletedBy       INT           NULL
            CONSTRAINT FK_NonWorkingDay_DeletedBy REFERENCES auth.[User] (UserId),
        CreatedAtUtc    DATETIME2     NOT NULL
            CONSTRAINT DF_NonWorkingDay_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CreatedBy       INT           NOT NULL
            CONSTRAINT FK_NonWorkingDay_CreatedBy REFERENCES auth.[User] (UserId),
        UpdatedAtUtc    DATETIME2     NULL,
        UpdatedBy       INT           NULL
            CONSTRAINT FK_NonWorkingDay_UpdatedBy REFERENCES auth.[User] (UserId),
        RowVer          ROWVERSION    NOT NULL,
        CONSTRAINT CK_NonWorkingDay_Scope CHECK (
            (DayKind = N'holiday' AND UserId IS NULL)
            OR (DayKind IN (N'vacation', N'off') AND UserId IS NOT NULL)
        )
    );
END;
GO

-- One live marker per person per day, and one statutory holiday per day for everyone.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_NonWorkingDay_User_Date')
    CREATE UNIQUE INDEX UX_NonWorkingDay_User_Date
        ON app.NonWorkingDay (UserId, [Date])
        WHERE IsDeleted = 0 AND UserId IS NOT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_NonWorkingDay_Holiday_Date')
    CREATE UNIQUE INDEX UX_NonWorkingDay_Holiday_Date
        ON app.NonWorkingDay ([Date])
        WHERE IsDeleted = 0 AND UserId IS NULL;
GO

-- The calendar reads a month, the duration sums read a few years.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_NonWorkingDay_Date')
    CREATE INDEX IX_NonWorkingDay_Date
        ON app.NonWorkingDay ([Date])
        INCLUDE (UserId, DayKind, Icon, Note)
        WHERE IsDeleted = 0;
GO
