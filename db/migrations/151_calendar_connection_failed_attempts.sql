-- 151_calendar_connection_failed_attempts.sql
-- How many syncs of a calendar connection have failed in a row. One failure is usually a passing
-- outage; several mean the person's calendar has stopped updating, and Settings says so. A sync
-- that works sets it back to zero. Idempotent.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.CalendarConnection', N'FailedAttempts') IS NULL
    ALTER TABLE app.CalendarConnection ADD FailedAttempts INT NOT NULL
        CONSTRAINT DF_CalendarConnection_FailedAttempts DEFAULT (0);
GO
