-- Starts a new calendar subscription link for the signed-in user, revoking the old one, in one
-- transaction (ADR-0086 §2.1). The app makes the token and passes only its SHA-256 hash.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarFeed_Create
    @ActorUserId INT,
    @TokenHash CHAR(64)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    IF @TokenHash IS NULL OR @TokenHash LIKE N'%[^0-9a-f]%'
        THROW 50004, N'VALIDATION:A link needs a token', 1;

    BEGIN TRANSACTION;
        UPDATE app.CalendarFeedToken WITH (UPDLOCK, HOLDLOCK)
        SET RevokedAtUtc = SYSUTCDATETIME()
        WHERE UserId = @ActorUserId AND RevokedAtUtc IS NULL;

        INSERT app.CalendarFeedToken (UserId, TokenHash)
        VALUES (@ActorUserId, @TokenHash);
    COMMIT;

    SELECT CreatedAtUtc, LastUsedAtUtc
    FROM app.CalendarFeedToken
    WHERE UserId = @ActorUserId AND RevokedAtUtc IS NULL;
END;
GO
