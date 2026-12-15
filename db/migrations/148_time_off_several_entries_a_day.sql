-- 148_time_off_several_entries_a_day.sql — a person may have more than one time-off entry on one
--   day (a morning at the dentist and an afternoon of training), so the two indexes that kept one
--   entry per person per day stop being unique. A statutory holiday stays one per date.
-- Idempotent: safe to re-run.
USE ProjectManager;
GO

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_NonWorkingDay_Person_Date'
           AND object_id = OBJECT_ID(N'app.NonWorkingDay'))
    DROP INDEX UX_NonWorkingDay_Person_Date ON app.NonWorkingDay;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_NonWorkingDay_Person_Date'
               AND object_id = OBJECT_ID(N'app.NonWorkingDay'))
    CREATE INDEX IX_NonWorkingDay_Person_Date
        ON app.NonWorkingDay (PersonId, [Date])
        WHERE IsDeleted = 0 AND PersonId IS NOT NULL;
GO

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_NonWorkingDay_User_Date'
           AND object_id = OBJECT_ID(N'app.NonWorkingDay'))
    DROP INDEX UX_NonWorkingDay_User_Date ON app.NonWorkingDay;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_NonWorkingDay_User_Date'
               AND object_id = OBJECT_ID(N'app.NonWorkingDay'))
    CREATE INDEX IX_NonWorkingDay_User_Date
        ON app.NonWorkingDay (UserId, [Date])
        WHERE IsDeleted = 0 AND UserId IS NOT NULL;
GO
