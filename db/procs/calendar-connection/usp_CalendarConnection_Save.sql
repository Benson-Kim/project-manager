-- usp_CalendarConnection_Save — connect (or reconnect) one of the actor's calendar accounts. A
-- reconnect replaces the token and app calendar, forgets the change token and drops the old event
-- links, so the next sync starts clean. @TimeZone is the person's own zone, checked by the caller.
-- The audit row never holds the token.
-- Access: own rows only. THROW 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_Save
    @ActorUserId           INT,
    @Provider              NVARCHAR(20),
    @AccountEmail          NVARCHAR(320),
    @EncryptedRefreshToken VARBINARY(4000),
    @CalendarId            NVARCHAR(1024),
    @TimeZone              NVARCHAR(64)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @Provider NOT IN (N'google', N'microsoft', N'icloud')
        THROW 50004, N'VALIDATION:Unknown calendar provider', 1;
    IF @EncryptedRefreshToken IS NULL OR DATALENGTH(@EncryptedRefreshToken) < 29
        THROW 50004, N'VALIDATION:The calendar sign-in did not complete', 1;
    IF @TimeZone IS NULL OR LEN(@TimeZone) = 0 OR @TimeZone LIKE N'%[^-A-Za-z0-9_+/]%'
        THROW 50004, N'VALIDATION:The time zone is not recognised', 1;

    BEGIN TRAN;

    DECLARE @Id INT = (
        SELECT CalendarConnectionId FROM app.CalendarConnection WITH (UPDLOCK, HOLDLOCK)
        WHERE UserId = @ActorUserId AND Provider = @Provider);

    IF @Id IS NULL
    BEGIN
        INSERT INTO app.CalendarConnection (UserId, Provider, AccountEmail, EncryptedRefreshToken, CalendarId, TimeZone)
        VALUES (@ActorUserId, @Provider, @AccountEmail, @EncryptedRefreshToken, @CalendarId, @TimeZone);
        SET @Id = SCOPE_IDENTITY();
    END
    ELSE
    BEGIN
        DELETE FROM app.CalendarEventLink WHERE CalendarConnectionId = @Id;
        UPDATE app.CalendarConnection
        SET AccountEmail = @AccountEmail, EncryptedRefreshToken = @EncryptedRefreshToken,
            CalendarId = @CalendarId, TimeZone = @TimeZone, SyncToken = NULL, LastSyncUtc = NULL, LastAttemptUtc = NULL,
            Status = N'active', LastError = NULL, FailedAttempts = 0
        WHERE CalendarConnectionId = @Id;
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Connect', N'app.CalendarConnection', CAST(@Id AS NVARCHAR(64)), @Provider,
            NULL, (SELECT @Provider AS Provider, @AccountEmail AS AccountEmail FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT CalendarConnectionId, Provider, AccountEmail, TimeZone, LastSyncUtc, Status, LastError, CreatedAtUtc
    FROM app.CalendarConnection
    WHERE CalendarConnectionId = @Id;
END;
GO
