-- Turns off the signed-in user's calendar subscription link (ADR-0086 §2.1). Calendars that
-- subscribed to it get nothing from then on. Audited.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarFeed_Revoke
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @Revoked TABLE (CalendarFeedTokenId INT NOT NULL);
    UPDATE app.CalendarFeedToken
    SET RevokedAtUtc = SYSUTCDATETIME()
    OUTPUT inserted.CalendarFeedTokenId INTO @Revoked
    WHERE UserId = @ActorUserId AND RevokedAtUtc IS NULL;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    SELECT @ActorUserId, N'Revoke', N'app.CalendarFeedToken', CAST(r.CalendarFeedTokenId AS NVARCHAR(64)), N'To-do calendar link',
           N'{"Revoked":false}', N'{"Revoked":true}'
    FROM @Revoked AS r;

    COMMIT;
END;
GO
