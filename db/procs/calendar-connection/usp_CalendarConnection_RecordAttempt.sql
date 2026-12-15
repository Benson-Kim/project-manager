-- usp_CalendarConnection_RecordAttempt — note that a sync of the actor's connection was tried and did
-- not finish, so the background sync takes the others first. Keeps a refresh token the provider
-- rotated before the failure. The last success, the change token and the status stay as they were.
-- @RowVer: another sync of the account that finished first stands.
-- Access: own rows only. THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW, 50002 CONFLICT.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_RecordAttempt
    @ActorUserId           INT,
    @CalendarConnectionId  INT,
    @RowVer                BINARY(8),
    @EncryptedRefreshToken VARBINARY(4000) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @OwnerId INT, @CurrentRowVer BINARY(8);
    SELECT @OwnerId = UserId, @CurrentRowVer = RowVer
    FROM app.CalendarConnection WITH (UPDLOCK, HOLDLOCK)
    WHERE CalendarConnectionId = @CalendarConnectionId;

    IF @OwnerId IS NULL
        THROW 50001, N'NOT_FOUND:Calendar connection not found', 1;
    IF @OwnerId <> @ActorUserId
        THROW 50003, N'FORBIDDEN_ROW:You can only sync your own calendar', 1;
    IF @CurrentRowVer <> @RowVer
        THROW 50002, N'CONFLICT:The calendar was synced at the same time', 1;

    UPDATE app.CalendarConnection
    SET LastAttemptUtc = SYSUTCDATETIME(),
        EncryptedRefreshToken = COALESCE(@EncryptedRefreshToken, EncryptedRefreshToken)
    WHERE CalendarConnectionId = @CalendarConnectionId;

    COMMIT;
END;
GO
