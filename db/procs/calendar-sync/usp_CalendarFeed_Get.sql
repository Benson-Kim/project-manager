-- The signed-in user's live calendar subscription link, if any (ADR-0086 §2.1). The token is never
-- returned: only its hash is kept. The caller passes the session's own user id.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarFeed_Get
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SELECT CreatedAtUtc, LastUsedAtUtc
    FROM app.CalendarFeedToken
    WHERE UserId = @ActorUserId AND RevokedAtUtc IS NULL;
END;
GO
