-- usp_Audit_ListForProject — Manager-gated audit log for a single live project.
-- Excludes auth.*/system.* entities and authentication actions, and never selects IpAddress.
-- Enforces Manager access on @ProjectId (overrides never widen project-audit).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Audit_ListForProject
    @ProjectId   INT,
    @ActorUserId INT,
    @Search      NVARCHAR(100) = NULL,
    @Action      NVARCHAR(50)  = NULL,
    @EntityName  NVARCHAR(128) = NULL,
    @FromUtc     DATETIME2     = NULL,
    @ToUtc       DATETIME2     = NULL,
    @Page        INT           = 1,
    @PageSize    INT           = 25
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Manager';

    SET @Page     = CASE WHEN @Page IS NULL OR @Page < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN @PageSize IS NULL OR @PageSize < 1 THEN 1
                         WHEN @PageSize > 100 THEN 100 ELSE @PageSize END;
    SET @Action     = NULLIF(LTRIM(RTRIM(@Action)), N'');
    SET @EntityName = NULLIF(LTRIM(RTRIM(@EntityName)), N'');

    IF @Search IS NOT NULL
    BEGIN
        SET @Search = NULLIF(LTRIM(RTRIM(@Search)), N'');
        IF @Search IS NOT NULL
            SET @Search = REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[');
    END;

    SELECT a.AuditLogId,
           a.ProjectId,
           a.ActorUserId,
           u.DisplayName AS ActorName,
           u.Username AS ActorUsername,
           a.Action,
           a.EntityName,
           a.EntityId,
           a.EntityDisplayName,
           a.OccurredAtUtc,
           TotalCount = COUNT(*) OVER ()
    FROM audit.AuditLog AS a
    LEFT JOIN auth.[User] AS u ON u.UserId = a.ActorUserId
    WHERE a.ProjectId = @ProjectId
      AND a.EntityName NOT LIKE N'auth.%'
      AND a.EntityName NOT LIKE N'system.%'
      AND a.Action NOT IN (N'Login', N'LoginFailed', N'LoginRateLimited', N'Logout',
                           N'PasswordChanged', N'ChangePasswordFailed', N'SessionRevoked', N'DesktopRestore')
      AND (@Action IS NULL OR a.Action = @Action)
      AND (@EntityName IS NULL OR a.EntityName = @EntityName)
      AND (@FromUtc IS NULL OR a.OccurredAtUtc >= @FromUtc)
      AND (@ToUtc IS NULL OR a.OccurredAtUtc <= @ToUtc)
      AND (@Search IS NULL
           OR a.Action LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR a.EntityName LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR a.EntityId LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR a.EntityDisplayName LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR u.DisplayName LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR u.Username LIKE N'%' + @Search + N'%' ESCAPE N'\')
    ORDER BY a.OccurredAtUtc DESC, a.AuditLogId DESC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
