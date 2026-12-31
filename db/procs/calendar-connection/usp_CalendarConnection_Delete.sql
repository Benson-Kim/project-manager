-- usp_CalendarConnection_Delete — disconnect one of the actor's calendar accounts. The stored
-- sign-in goes; the row keeps its app calendar and event links, so connecting the same account
-- again duplicates nothing. @AccountEmailHash is the app's keyed hash of the row's address. The
-- caller revokes the token at the provider first. Disconnecting twice is not an error.
-- Access: own rows only. THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW, 50002 CONFLICT.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_Delete
    @ActorUserId          INT,
    @CalendarConnectionId INT,
    @AccountEmailHash     CHAR(64) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    -- Connecting and disconnecting of one person take turns (usp_CalendarConnection_Save).
    DECLARE @Resource NVARCHAR(255) = CONCAT(N'calendar-connection:', @ActorUserId), @Lock INT;
    EXEC @Lock = sp_getapplock @Resource = @Resource, @LockMode = 'Exclusive',
                               @LockOwner = 'Transaction', @LockTimeout = 15000;
    IF @Lock < 0
        THROW 50002, N'CONFLICT:The calendar was changed at the same time', 1;

    DECLARE @OwnerId INT = (
        SELECT UserId FROM app.CalendarConnection WITH (UPDLOCK, HOLDLOCK)
        WHERE CalendarConnectionId = @CalendarConnectionId);

    IF @OwnerId IS NULL
        THROW 50001, N'NOT_FOUND:Calendar connection not found', 1;
    IF @OwnerId <> @ActorUserId
        THROW 50003, N'FORBIDDEN_ROW:You can only disconnect your own calendar', 1;

    EXEC dbo.usp_CalendarConnection_PutAway @ActorUserId = @ActorUserId,
        @CalendarConnectionId = @CalendarConnectionId, @AccountEmailHash = @AccountEmailHash;

    COMMIT;
END;
GO
