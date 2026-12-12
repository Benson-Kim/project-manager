-- usp_CalendarConnection_GetForSync — one of the actor's connections with what a sync needs: the
-- encrypted token, the app calendar, the person's time zone and the provider's change token.
-- Server code only.
-- Access: own rows only. THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_GetForSync
    @ActorUserId          INT,
    @CalendarConnectionId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @OwnerId INT = (SELECT UserId FROM app.CalendarConnection WHERE CalendarConnectionId = @CalendarConnectionId);
    IF @OwnerId IS NULL
        THROW 50001, N'NOT_FOUND:Calendar connection not found', 1;
    IF @OwnerId <> @ActorUserId
        THROW 50003, N'FORBIDDEN_ROW:You can only sync your own calendar', 1;

    SELECT CalendarConnectionId, UserId, Provider, AccountEmail, EncryptedRefreshToken, CalendarId,
           TimeZone, SyncToken, LastSyncUtc, Status, RowVer
    FROM app.CalendarConnection
    WHERE CalendarConnectionId = @CalendarConnectionId;
END;
GO
