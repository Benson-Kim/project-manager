-- usp_CalendarConnection_Delete — disconnect one of the actor's calendar accounts. The row and its
-- event links go; the app calendar stays in the account for the person to remove. The caller revokes
-- the token at the provider first.
-- Access: own rows only. THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_Delete
    @ActorUserId          INT,
    @CalendarConnectionId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @OwnerId INT, @Provider NVARCHAR(20), @AccountEmail NVARCHAR(320);
    SELECT @OwnerId = UserId, @Provider = Provider, @AccountEmail = AccountEmail
    FROM app.CalendarConnection WITH (UPDLOCK, HOLDLOCK)
    WHERE CalendarConnectionId = @CalendarConnectionId;

    IF @OwnerId IS NULL
        THROW 50001, N'NOT_FOUND:Calendar connection not found', 1;
    IF @OwnerId <> @ActorUserId
        THROW 50003, N'FORBIDDEN_ROW:You can only disconnect your own calendar', 1;

    DELETE FROM app.CalendarConnection WHERE CalendarConnectionId = @CalendarConnectionId;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Disconnect', N'app.CalendarConnection', CAST(@CalendarConnectionId AS NVARCHAR(64)), @Provider,
            (SELECT @Provider AS Provider, @AccountEmail AS AccountEmail FOR JSON PATH, WITHOUT_ARRAY_WRAPPER), NULL);

    COMMIT;
END;
GO
