-- An account that is inactive or deleted keeps no calendar connection. Turning an account off now
-- removes them (usp_CalendarConnection_RemoveAllForUser); this removes, the same way, those of
-- accounts turned off before, also after an older backup is restored.
-- Idempotent.
USE ProjectManager;
GO

SET XACT_ABORT ON;
BEGIN TRAN;

DECLARE @Removed TABLE (
    CalendarConnectionId INT NOT NULL, Provider NVARCHAR(20) NOT NULL, [Status] NVARCHAR(20) NOT NULL);

DELETE c
OUTPUT deleted.CalendarConnectionId, deleted.Provider, deleted.[Status] INTO @Removed
FROM app.CalendarConnection AS c
JOIN auth.[User] AS u ON u.UserId = c.UserId
WHERE u.IsActive = 0 OR u.IsDeleted = 1;

INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson)
SELECT NULL, N'Delete', N'app.CalendarConnection', CAST(r.CalendarConnectionId AS NVARCHAR(64)), r.Provider,
       (SELECT r.Provider AS Provider, r.[Status] AS [Status] FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
FROM @Removed AS r;

COMMIT;
GO
