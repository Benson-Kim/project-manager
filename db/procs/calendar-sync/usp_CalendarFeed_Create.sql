-- Starts a new calendar subscription link for the signed-in user, revoking the old one, in one
-- transaction (ADR-0086 §2.1). The app makes the token and passes only its SHA-256 hash.
-- @TimeZone is the maker's own zone: the link is read with nobody signed in. Audited without the hash.
-- The user row is locked first, as a password change does: links made at once queue up, and a link
-- and a password change wait for each other instead of deadlocking.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarFeed_Create
    @ActorUserId INT,
    @TokenHash CHAR(64),
    @TimeZone NVARCHAR(64) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @TokenHash IS NULL OR @TokenHash LIKE N'%[^0-9a-f]%'
        THROW 50004, N'VALIDATION:A link needs a token', 1;
    IF @TimeZone IS NOT NULL AND (LEN(@TimeZone) = 0 OR @TimeZone LIKE N'%[^-A-Za-z0-9_+/]%')
        THROW 50004, N'VALIDATION:The time zone is not recognised', 1;

    BEGIN TRANSACTION;
        DECLARE @LockedUser INT;
        SELECT @LockedUser = UserId
        FROM auth.[User] WITH (UPDLOCK, HOLDLOCK)
        WHERE UserId = @ActorUserId;

        DECLARE @Replaced TABLE (CalendarFeedTokenId INT NOT NULL);
        UPDATE app.CalendarFeedToken
        SET RevokedAtUtc = SYSUTCDATETIME()
        OUTPUT inserted.CalendarFeedTokenId INTO @Replaced
        WHERE UserId = @ActorUserId AND RevokedAtUtc IS NULL;

        INSERT app.CalendarFeedToken (UserId, TokenHash, TimeZone)
        VALUES (@ActorUserId, @TokenHash, @TimeZone);
        DECLARE @Id INT = SCOPE_IDENTITY();

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
        SELECT @ActorUserId, N'Revoke', N'app.CalendarFeedToken', CAST(r.CalendarFeedTokenId AS NVARCHAR(64)), N'To-do calendar link',
               N'{"Revoked":false}', N'{"Revoked":true}'
        FROM @Replaced AS r;
        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
        VALUES (@ActorUserId, N'Create', N'app.CalendarFeedToken', CAST(@Id AS NVARCHAR(64)), N'To-do calendar link',
                (SELECT @Id AS CalendarFeedTokenId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    COMMIT;

    SELECT CreatedAtUtc, LastUsedAtUtc
    FROM app.CalendarFeedToken
    WHERE TokenHash = @TokenHash;
END;
GO
