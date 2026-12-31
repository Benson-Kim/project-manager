-- usp_CalendarConnection_RemoveAllForUser — delete every calendar connection a user has, whatever
-- its status, with its saved sign-in and, by cascade, its event links. For an account that stops
-- being active: the events already in the calendar stay, and nothing is revoked at the provider,
-- which could end other sign-ins of the same calendar account. Each row gets an audit row that
-- holds neither the address nor the sign-in.
-- Access: called only by the user procedures, inside their transaction and after their checks.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarConnection_RemoveAllForUser
    @UserId      INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Removed TABLE (
        CalendarConnectionId INT NOT NULL, Provider NVARCHAR(20) NOT NULL, [Status] NVARCHAR(20) NOT NULL);

    DELETE FROM app.CalendarConnection
    OUTPUT deleted.CalendarConnectionId, deleted.Provider, deleted.[Status] INTO @Removed
    WHERE UserId = @UserId;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson)
    SELECT @ActorUserId, N'Delete', N'app.CalendarConnection', CAST(r.CalendarConnectionId AS NVARCHAR(64)), r.Provider,
           (SELECT r.Provider AS Provider, r.[Status] AS [Status] FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM @Removed AS r;
END;
GO
