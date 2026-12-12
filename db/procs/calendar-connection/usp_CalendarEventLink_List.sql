-- usp_CalendarEventLink_List — every event link of one of the actor's connections, for a sync.
-- Access: own rows only. THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarEventLink_List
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

    SELECT TodoItemId, OccursOn, ExternalEventId, ETag, PushedHash
    FROM app.CalendarEventLink
    WHERE CalendarConnectionId = @CalendarConnectionId;
END;
GO
