-- usp_CalendarConnection_ListActive — who to sync on the server edition: every connection of an
-- active user that does not wait for them to connect again (a failing one is still tried), the one
-- tried longest ago first, whether or not that try worked. Ids only; each sync then runs as that user.
-- Access: the server's background sync only; returns no tokens.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_ListActive
    @Limit INT = 500
AS
BEGIN
    SET NOCOUNT ON;

    SELECT TOP (@Limit) c.CalendarConnectionId, c.UserId
    FROM app.CalendarConnection AS c
    JOIN auth.[User] AS u ON u.UserId = c.UserId
    WHERE c.Status IN (N'active', N'error') AND u.IsActive = 1 AND u.IsDeleted = 0
    ORDER BY COALESCE(c.LastAttemptUtc, c.LastSyncUtc), c.CalendarConnectionId;
END;
GO
