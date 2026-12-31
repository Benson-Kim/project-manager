-- usp_CalendarConnection_RecordAttempt — note that a sync of the actor's connection was tried and did
-- not finish, so the background sync takes the others first. Keeps a refresh token the provider
-- rotated before the failure. The last success and the change token stay as they were.
-- @LastError: why it failed; three failures in a row turn an active connection to 'error', which the
-- background sync keeps trying. NULL notes a try that says nothing about the connection's health.
-- @LastErrorKind: what kind of problem @LastError says it is; NULL for one with no sentence of its own.
-- @Counts: 0 keeps @LastError for the owner to read without counting it as a failure.
-- @RowVer: another sync of the account that finished first stands.
-- Access: own rows only. THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW, 50002 CONFLICT.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_RecordAttempt
    @ActorUserId           INT,
    @CalendarConnectionId  INT,
    @RowVer                BINARY(8),
    @EncryptedRefreshToken VARBINARY(4000) = NULL,
    @LastError             NVARCHAR(400) = NULL,
    @Counts                BIT = 1,
    @LastErrorKind         NVARCHAR(20) = NULL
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
        FailedAttempts = CASE WHEN @LastError IS NULL OR @Counts = 0 THEN FailedAttempts ELSE FailedAttempts + 1 END,
        Status = CASE WHEN @LastError IS NOT NULL AND @Counts = 1 AND Status = N'active' AND FailedAttempts + 1 >= 3
                      THEN N'error' ELSE Status END,
        LastError = CASE WHEN @LastError IS NOT NULL AND Status <> N'reconnect'
                         THEN @LastError ELSE LastError END,
        LastErrorKind = CASE WHEN @LastError IS NOT NULL AND Status <> N'reconnect'
                             THEN @LastErrorKind ELSE LastErrorKind END,
        EncryptedRefreshToken = COALESCE(@EncryptedRefreshToken, EncryptedRefreshToken)
    WHERE CalendarConnectionId = @CalendarConnectionId;

    COMMIT;
END;
GO
