-- ufn_Permission_CanRead — inline check for per-section read denials.
-- Returns CanRead = 1 when the actor is Admin, when the record is project-less, or when the actor
-- holds no explicit Allowed = 0 override on Verb = 'read' for @Module in @ProjectId.
-- Membership (ufn_AccessLevel_Resolve IS NOT NULL) must still be checked by callers.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Permission_CanRead
(
    @ActorRole   NVARCHAR(50),
    @ActorUserId INT,
    @ProjectId   INT,
    @Module      NVARCHAR(50)
)
RETURNS TABLE
AS
RETURN
    SELECT CanRead = CAST(
        CASE WHEN @ActorRole = N'Admin' THEN 1
             WHEN @ProjectId IS NULL THEN 1
             WHEN NOT EXISTS (
                 SELECT 1 FROM app.ProjectPermissionOverride o
                 WHERE o.ProjectId = @ProjectId
                   AND o.UserId = @ActorUserId
                   AND o.[Module] = @Module
                   AND o.Verb = N'read'
                   AND o.Allowed = 0
             ) THEN 1
             ELSE 0
        END AS BIT);
GO
