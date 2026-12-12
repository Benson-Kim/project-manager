-- 113_todo_recurrence_details.sql — prototype recurrence controls.
-- Columns first: a check constraint cannot name a column that does not exist yet.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.TodoRecurrence', N'MonthDay') IS NULL
    ALTER TABLE app.TodoRecurrence ADD MonthDay TINYINT NULL;
GO

IF COL_LENGTH(N'app.TodoRecurrence', N'ScheduleBasis') IS NULL
    ALTER TABLE app.TodoRecurrence ADD ScheduleBasis NVARCHAR(20) NOT NULL
        CONSTRAINT DF_TodoRecurrence_ScheduleBasis DEFAULT N'scheduled';
GO

IF COL_LENGTH(N'app.TodoRecurrence', N'WeekendHandling') IS NULL
    ALTER TABLE app.TodoRecurrence ADD WeekendHandling NVARCHAR(20) NOT NULL
        CONSTRAINT DF_TodoRecurrence_WeekendHandling DEFAULT N'allow';
GO

IF COL_LENGTH(N'app.TodoRecurrence', N'YearMonth') IS NULL
    ALTER TABLE app.TodoRecurrence ADD YearMonth TINYINT NULL;
GO

IF COL_LENGTH(N'app.TodoRecurrence', N'YearDay') IS NULL
    ALTER TABLE app.TodoRecurrence ADD YearDay TINYINT NULL;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_TodoRecurrence_ScheduleBasis'
)
    ALTER TABLE app.TodoRecurrence ADD CONSTRAINT CK_TodoRecurrence_ScheduleBasis
        CHECK (ScheduleBasis IN (N'scheduled', N'completion'));
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_TodoRecurrence_WeekendHandling'
)
    ALTER TABLE app.TodoRecurrence ADD CONSTRAINT CK_TodoRecurrence_WeekendHandling
        CHECK (WeekendHandling IN (N'allow', N'prevFri', N'nextMon'));
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_TodoRecurrence_YearMonth'
)
    ALTER TABLE app.TodoRecurrence ADD CONSTRAINT CK_TodoRecurrence_YearMonth
        CHECK (YearMonth IS NULL OR YearMonth BETWEEN 0 AND 11);
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_TodoRecurrence_YearDay'
)
    ALTER TABLE app.TodoRecurrence ADD CONSTRAINT CK_TodoRecurrence_YearDay
        CHECK (YearDay IS NULL OR YearDay BETWEEN 1 AND 31);
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE name = N'CK_TodoRecurrence_MonthDay'
)
    ALTER TABLE app.TodoRecurrence ADD CONSTRAINT CK_TodoRecurrence_MonthDay
        CHECK (MonthDay IS NULL OR MonthDay BETWEEN 1 AND 31);
GO
