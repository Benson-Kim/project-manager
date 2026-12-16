-- Whose calendar a subscription link opens (ADR-0086 §2.1): the user id, and the zone its
-- times mean, for a live link of an active account, else no row. Called by the public feed route with the hash of the token in the URL, so
-- it is the one calendar-feed proc without an actor. Notes when the link was last used.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarFeed_Resolve
    @TokenHash CHAR(64)
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @UserId INT, @TimeZone NVARCHAR(64);

    SELECT @UserId = t.UserId, @TimeZone = t.TimeZone
    FROM app.CalendarFeedToken t
    JOIN auth.[User] u ON u.UserId = t.UserId
    WHERE t.TokenHash = @TokenHash
      AND t.RevokedAtUtc IS NULL
      AND u.IsActive = 1
      AND u.IsDeleted = 0;

    IF @UserId IS NULL RETURN;

    UPDATE app.CalendarFeedToken
    SET LastUsedAtUtc = SYSUTCDATETIME()
    WHERE TokenHash = @TokenHash
      AND (LastUsedAtUtc IS NULL OR LastUsedAtUtc < DATEADD(MINUTE, -5, SYSUTCDATETIME()));

    SELECT @UserId AS UserId, @TimeZone AS TimeZone;
END;
GO
