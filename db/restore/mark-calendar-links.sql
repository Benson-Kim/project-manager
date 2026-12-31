-- Run against a database that has just been restored, before the app can use it: the restored
-- to-dos are older than what the calendar holds, and the next sync must not read that as edits.
-- Links are kept, being the only way to reach their events again, and marked so the app's version
-- wins until each is next saved. The zeros are a value no real SHA-256 gives; without the ETag no
-- write is refused for a change made since the backup. A backup from before calendar sync has
-- neither table. Safe to run again. No USE and no GO: the caller names the database.
IF DB_NAME() IN (N'master', N'model', N'msdb', N'tempdb')
    THROW 50004, N'VALIDATION:Name the restored database', 1;

IF OBJECT_ID(N'app.CalendarEventLink', N'U') IS NOT NULL
    UPDATE app.CalendarEventLink SET PushedHash = REPLICATE('0', 64), ETag = NULL;

IF OBJECT_ID(N'app.CalendarConnection', N'U') IS NOT NULL
    UPDATE app.CalendarConnection SET SyncToken = NULL;
