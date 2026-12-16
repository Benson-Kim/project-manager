-- usp_CalendarFeed_RevokeAllForUser — turn off every calendar link a user has, their own to-do link
-- and their project links. A link opens without a sign-in, so it must not outlive the password that
-- made it. Each link turned off gets the audit row its own revoke procedure writes.
-- Access: called only by the user procedures, inside their transaction and after their checks.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_CalendarFeed_RevokeAllForUser
    @UserId      INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Own TABLE (CalendarFeedTokenId INT NOT NULL);
    UPDATE app.CalendarFeedToken
    SET RevokedAtUtc = SYSUTCDATETIME()
    OUTPUT inserted.CalendarFeedTokenId INTO @Own
    WHERE UserId = @UserId AND RevokedAtUtc IS NULL;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    SELECT @ActorUserId, N'Revoke', N'app.CalendarFeedToken', CAST(r.CalendarFeedTokenId AS NVARCHAR(64)), N'To-do calendar link',
           N'{"Revoked":false}', N'{"Revoked":true}'
    FROM @Own AS r;

    DECLARE @Revoked TABLE (CalendarFeedTokenId INT NOT NULL, ProjectId INT NOT NULL, Label NVARCHAR(100) NULL);

    UPDATE app.ProjectCalendarFeedToken
    SET RevokedAtUtc = SYSUTCDATETIME()
    OUTPUT inserted.CalendarFeedTokenId, inserted.ProjectId, inserted.Label INTO @Revoked
    WHERE UserId = @UserId AND RevokedAtUtc IS NULL;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    SELECT @ActorUserId, r.ProjectId, N'Revoke', N'app.ProjectCalendarFeedToken', CAST(r.CalendarFeedTokenId AS NVARCHAR(64)),
           COALESCE(r.Label, NULLIF(LEFT(LTRIM(RTRIM(p.ProjectName)), 255), N'')),
           N'{"Revoked":false}', N'{"Revoked":true}'
    FROM @Revoked AS r
    JOIN app.Project AS p ON p.ProjectId = r.ProjectId;
END;
GO
