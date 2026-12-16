-- 155_calendar_link_time_zone.sql
-- A calendar link is read by a calendar service with nobody signed in, so it has to remember whose
-- 09:00 its times mean: the time zone of the person who made it. NULL on a link from before this
-- means the server's own zone.
-- The project link procedures are renamed usp_ProjectCalendarFeed_*, after their table, because
-- usp_CalendarFeed_* and usp_CalendarFeedToken_* could not be told apart. Idempotent.
USE ProjectManager;
GO

IF COL_LENGTH(N'app.CalendarFeedToken', N'TimeZone') IS NULL
    ALTER TABLE app.CalendarFeedToken ADD TimeZone NVARCHAR(64) NULL;
GO

IF COL_LENGTH(N'app.ProjectCalendarFeedToken', N'TimeZone') IS NULL
    ALTER TABLE app.ProjectCalendarFeedToken ADD TimeZone NVARCHAR(64) NULL;
GO

DROP PROCEDURE IF EXISTS dbo.usp_CalendarFeedToken_Create;
DROP PROCEDURE IF EXISTS dbo.usp_CalendarFeedToken_List;
DROP PROCEDURE IF EXISTS dbo.usp_CalendarFeedToken_Resolve;
DROP PROCEDURE IF EXISTS dbo.usp_CalendarFeedToken_Revoke;
GO
