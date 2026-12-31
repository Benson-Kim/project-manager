-- usp_CalendarConnection_Save — connect (or reconnect) one of the actor's calendar accounts.
-- The same account (ufn_CalendarConnection_OfAccount) keeps its row, app calendar and event links
-- and gets the new sign-in; the change token is forgotten, so the next sync reads everything. After
-- a disconnect the links are also marked so the app's version wins, as after a restore: what was
-- changed in the calendar while it was not connected is not taken for an edit. Another account
-- gets its own row, and the one connected until then is disconnected with its links untouched.
-- @OtherAccountEmailHash stands for that row's address, and is used only while the row still holds
-- @OtherAccountEmail, the address it was made from.
-- @CalendarId replaces the stored calendar when it names another one, and its links then go; NULL
-- keeps the stored one. @TimeZone is the person's own zone, checked by the caller. The audit row
-- never holds the token.
-- An inactive account is refused, so a sign-in that finishes late stores nothing.
-- Access: own rows only. THROW 50003 FORBIDDEN_ROW, 50004 VALIDATION, 50002 CONFLICT.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_Save
    @ActorUserId           INT,
    @Provider              NVARCHAR(20),
    @AccountEmail          NVARCHAR(320),
    @EncryptedRefreshToken VARBINARY(4000),
    @CalendarId            NVARCHAR(1024),
    @TimeZone              NVARCHAR(64),
    @AccountEmailHash      CHAR(64) = NULL,
    @AccountSubjectHash    CHAR(64) = NULL,
    @ClientIdHash          CHAR(64) = NULL,
    @OtherAccountEmail     NVARCHAR(320) = NULL,
    @OtherAccountEmailHash CHAR(64) = NULL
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

    -- Locked to the commit, and before the application lock: a deactivation under way is waited
    -- for, and one that starts now waits and then deletes what is saved here.
    IF NOT EXISTS (SELECT 1 FROM auth.[User] WITH (HOLDLOCK)
                   WHERE UserId = @ActorUserId AND IsActive = 1 AND IsDeleted = 0)
        THROW 50003, N'FORBIDDEN_ROW:Unknown or inactive user', 1;

    DECLARE @Resource NVARCHAR(255) = CONCAT(N'calendar-connection:', @ActorUserId), @Lock INT;
    EXEC @Lock = sp_getapplock @Resource = @Resource, @LockMode = 'Exclusive',
                               @LockOwner = 'Transaction', @LockTimeout = 15000;
    IF @Lock < 0
        THROW 50002, N'CONFLICT:The calendar was changed at the same time', 1;

    DECLARE @Id INT = (
        SELECT CalendarConnectionId
        FROM dbo.ufn_CalendarConnection_OfAccount(
            @ActorUserId, @Provider, @AccountSubjectHash, @AccountEmail, @AccountEmailHash));

    DECLARE @OtherId INT, @OtherHash CHAR(64);
    SELECT @OtherId = CalendarConnectionId,
           @OtherHash = CASE WHEN AccountEmail = @OtherAccountEmail THEN @OtherAccountEmailHash END
    FROM app.CalendarConnection
    WHERE UserId = @ActorUserId AND Provider = @Provider AND [Status] <> N'disconnected'
      AND CalendarConnectionId <> COALESCE(@Id, 0);
    IF @OtherId IS NOT NULL
        EXEC dbo.usp_CalendarConnection_PutAway @ActorUserId = @ActorUserId,
            @CalendarConnectionId = @OtherId, @AccountEmailHash = @OtherHash;

    IF @Id IS NULL
    BEGIN
        INSERT INTO app.CalendarConnection
            (UserId, Provider, AccountEmail, EncryptedRefreshToken, CalendarId, TimeZone,
             AccountEmailHash, AccountSubjectHash, ClientIdHash)
        VALUES (@ActorUserId, @Provider, @AccountEmail, @EncryptedRefreshToken, @CalendarId, @TimeZone,
                @AccountEmailHash, @AccountSubjectHash, @ClientIdHash);
        SET @Id = SCOPE_IDENTITY();
    END
    ELSE
    BEGIN
        DECLARE @StoredCalendarId NVARCHAR(1024), @StoredStatus NVARCHAR(20);
        SELECT @StoredCalendarId = CalendarId, @StoredStatus = [Status]
        FROM app.CalendarConnection WITH (UPDLOCK, HOLDLOCK)
        WHERE CalendarConnectionId = @Id;

        IF @CalendarId IS NOT NULL AND COALESCE(@StoredCalendarId, N'') <> @CalendarId
            DELETE FROM app.CalendarEventLink WHERE CalendarConnectionId = @Id;
        ELSE IF @StoredStatus = N'disconnected'
            -- The values db/restore/mark-calendar-links.sql writes.
            UPDATE app.CalendarEventLink SET PushedHash = REPLICATE('0', 64), ETag = NULL
            WHERE CalendarConnectionId = @Id;

        UPDATE app.CalendarConnection
        SET AccountEmail = @AccountEmail, EncryptedRefreshToken = @EncryptedRefreshToken,
            CalendarId = COALESCE(@CalendarId, CalendarId), TimeZone = @TimeZone,
            AccountEmailHash = @AccountEmailHash, AccountSubjectHash = @AccountSubjectHash,
            ClientIdHash = @ClientIdHash, SyncToken = NULL, LastSyncUtc = NULL, LastAttemptUtc = NULL,
            [Status] = N'active', LastError = NULL, LastErrorKind = NULL, FailedAttempts = 0
        WHERE CalendarConnectionId = @Id;
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Connect', N'app.CalendarConnection', CAST(@Id AS NVARCHAR(64)), @Provider,
            NULL, (SELECT @Provider AS Provider, @AccountEmail AS AccountEmail FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT CalendarConnectionId, Provider, AccountEmail, TimeZone, LastSyncUtc, Status, LastErrorKind, CreatedAtUtc
    FROM app.CalendarConnection
    WHERE CalendarConnectionId = @Id;
END;
GO
