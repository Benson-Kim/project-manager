-- 150_calendar_connection_last_attempt.sql
-- When each calendar connection was last tried, whatever came of it. The server's background sync
-- takes the connections that waited longest; going by the last success alone, the ones that keep
-- failing stayed at the head of the list and could hold the others back. Idempotent.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.CalendarConnection', N'LastAttemptUtc') IS NULL
    ALTER TABLE app.CalendarConnection ADD LastAttemptUtc DATETIME2 NULL;
GO
