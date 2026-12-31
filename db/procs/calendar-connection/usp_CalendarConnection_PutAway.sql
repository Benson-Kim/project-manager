-- usp_CalendarConnection_PutAway — disconnect one of the actor's rows inside the caller's
-- transaction: the sign-in and change token go, the app calendar and event links stay for when the
-- same account connects again. The address is replaced by its hash; a row with no hash keeps the
-- address, the only way left to know the account. A hash that differs from the stored one was made
-- with another key, so the stored subject hash cannot be matched any more and goes. Nothing happens
-- to a row already disconnected.
-- Access: own rows only. THROW 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_PutAway
    @ActorUserId          INT,
    @CalendarConnectionId INT,
    @AccountEmailHash     CHAR(64) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:A transaction is needed', 1;

    DECLARE @Provider NVARCHAR(20), @AccountEmail NVARCHAR(320);
    SELECT @Provider = Provider, @AccountEmail = AccountEmail
    FROM app.CalendarConnection WITH (UPDLOCK, HOLDLOCK)
    WHERE CalendarConnectionId = @CalendarConnectionId AND UserId = @ActorUserId
      AND [Status] <> N'disconnected';

    IF @Provider IS NULL
        RETURN;

    UPDATE app.CalendarConnection
    SET [Status] = N'disconnected',
        EncryptedRefreshToken = 0x,
        SyncToken = NULL,
        AccountEmail = CASE WHEN COALESCE(@AccountEmailHash, AccountEmailHash) IS NULL THEN AccountEmail END,
        AccountEmailHash = COALESCE(@AccountEmailHash, AccountEmailHash),
        AccountSubjectHash = CASE WHEN @AccountEmailHash IS NULL OR @AccountEmailHash = AccountEmailHash
                                  THEN AccountSubjectHash END,
        ClientIdHash = NULL,
        LastError = NULL,
        LastErrorKind = NULL,
        FailedAttempts = 0
    WHERE CalendarConnectionId = @CalendarConnectionId;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Disconnect', N'app.CalendarConnection', CAST(@CalendarConnectionId AS NVARCHAR(64)), @Provider,
            (SELECT @Provider AS Provider, @AccountEmail AS AccountEmail FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), NULL);
END;
GO
