-- Turns off the signed-in user's calendar subscription link (ADR-0086 §2.1). Calendars that
-- subscribed to it get nothing from then on.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarFeed_Revoke
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE app.CalendarFeedToken
    SET RevokedAtUtc = SYSUTCDATETIME()
    WHERE UserId = @ActorUserId AND RevokedAtUtc IS NULL;
END;
GO
