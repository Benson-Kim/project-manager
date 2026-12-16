-- usp_ProjectCalendarFeed_Resolve — who a calendar subscription link reads as (ADR-0091). Called by
-- the feed endpoint with the SHA-256 hash of the secret in the link; the secret never reaches SQL.
-- Answers UserId, ProjectId and the zone its times mean only while the link is not revoked, its user is active, its project is
-- live and the user can still read the project; otherwise no row. Every check runs again on every
-- fetch, so taking someone off a project or turning their account off stops their feed at once.
-- A link that resolves has LastUsedAtUtc stamped, at most every 5 minutes (no audit row: a calendar
-- app polls it often).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectCalendarFeed_Resolve
    @TokenHash BINARY(32)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @TokenHash IS NULL OR DATALENGTH(@TokenHash) <> 32
        RETURN;

    DECLARE @Found TABLE (CalendarFeedTokenId INT NOT NULL, UserId INT NOT NULL, ProjectId INT NOT NULL, TimeZone NVARCHAR(64) NULL);

    INSERT INTO @Found (CalendarFeedTokenId, UserId, ProjectId, TimeZone)
    SELECT t.CalendarFeedTokenId, t.UserId, t.ProjectId, t.TimeZone
    FROM app.ProjectCalendarFeedToken AS t
    JOIN auth.[User] AS u ON u.UserId = t.UserId AND u.IsActive = 1 AND u.IsDeleted = 0
    JOIN auth.Role AS r ON r.RoleId = u.RoleId
    JOIN app.Project AS p ON p.ProjectId = t.ProjectId AND p.IsDeleted = 0
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(r.Name, t.UserId, t.ProjectId, 0) AS acc
    WHERE t.TokenHash = @TokenHash
      AND t.RevokedAtUtc IS NULL
      AND acc.AccessLevel IS NOT NULL;

    IF NOT EXISTS (SELECT 1 FROM @Found)
        RETURN;

    UPDATE t
    SET LastUsedAtUtc = SYSUTCDATETIME()
    FROM app.ProjectCalendarFeedToken AS t
    JOIN @Found AS f ON f.CalendarFeedTokenId = t.CalendarFeedTokenId
    WHERE t.LastUsedAtUtc IS NULL OR t.LastUsedAtUtc < DATEADD(MINUTE, -5, SYSUTCDATETIME());

    SELECT UserId, ProjectId, TimeZone FROM @Found;
END;
GO
