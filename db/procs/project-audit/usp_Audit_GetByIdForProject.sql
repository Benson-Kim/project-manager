-- usp_Audit_GetByIdForProject — fetches one project-scoped audit entry with BeforeJson/AfterJson
-- for field-level diff inspection. Manager-gated on @ProjectId; never returns IpAddress
-- or auth/system entries, and rejects entries from any other project with 50001 NOT_FOUND.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Audit_GetByIdForProject
    @ProjectId   INT,
    @AuditLogId  BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Manager';

    SELECT a.AuditLogId,
           a.ProjectId,
           a.ActorUserId,
           u.DisplayName AS ActorName,
           u.Username AS ActorUsername,
           a.Action,
           a.EntityName,
           a.EntityId,
           a.EntityDisplayName,
           a.BeforeJson,
           a.AfterJson,
           a.OccurredAtUtc
    FROM audit.AuditLog AS a
    LEFT JOIN auth.[User] AS u ON u.UserId = a.ActorUserId
    WHERE a.AuditLogId = @AuditLogId
      AND a.ProjectId = @ProjectId
      AND a.EntityName NOT LIKE N'auth.%'
      AND a.EntityName NOT LIKE N'system.%'
      AND a.Action NOT IN (N'Login', N'LoginFailed', N'LoginRateLimited', N'Logout',
                           N'PasswordChanged', N'ChangePasswordFailed', N'SessionRevoked', N'DesktopRestore');

    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Audit entry not found', 1;
END;
GO
