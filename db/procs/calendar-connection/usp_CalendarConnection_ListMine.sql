-- usp_CalendarConnection_ListMine — the actor's connected calendar accounts, for Settings. The
-- encrypted token never leaves the database here.
-- Access: own rows only.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_ListMine
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT CalendarConnectionId, Provider, AccountEmail, TimeZone, LastSyncUtc, Status, LastError, CreatedAtUtc
    FROM app.CalendarConnection
    WHERE UserId = @ActorUserId
    ORDER BY Provider;
END;
GO
