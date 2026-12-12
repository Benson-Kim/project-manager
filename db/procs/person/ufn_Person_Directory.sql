-- ufn_Person_Directory — the people one actor may see, with what that actor may read of each
-- (ADR-0083, ADR-0090). The one rule for usp_Person_List and usp_Person_GetById:
--   * an actor who holds an external membership on any project (and is not an Admin) sees only
--     itself and the people of the projects it can open, and reads no email but its own;
--   * everyone else sees the whole directory;
--   * the hourly rate is an Admin's alone.
-- @ActorRole must come from dbo.usp_User_GetActorRole. Whether the actor can open a project is
-- dbo.ufn_AccessLevel_Resolve, as everywhere; no Person column decides it.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Person_Directory
(
    @ActorRole   NVARCHAR(50),
    @ActorUserId INT
)
RETURNS TABLE
AS
RETURN
    WITH actor AS (
        SELECT IsExternal = CAST(CASE WHEN @ActorRole <> N'Admin'
                                       AND EXISTS (SELECT 1 FROM app.ProjectAssignee AS pa
                                                   WHERE pa.UserId = @ActorUserId AND pa.IsDeleted = 0
                                                     AND pa.IsExternal = 1)
                                      THEN 1 ELSE 0 END AS BIT)
    )
    SELECT p.PersonId,
           p.DisplayName,
           Email = CASE WHEN a.IsExternal = 0 OR p.UserId = @ActorUserId THEN p.Email END,
           p.UserId,
           p.IsActive,
           p.IsExternal,
           p.RoleTitle,
           p.Department,
           p.DefaultWeeklyHours,
           DefaultHourlyRate = CASE WHEN @ActorRole = N'Admin' THEN p.DefaultHourlyRate END,
           RowVer = CAST(p.RowVer AS BIGINT)
    FROM app.Person AS p
    CROSS JOIN actor AS a
    WHERE p.IsDeleted = 0
      AND (a.IsExternal = 0
           OR p.UserId = @ActorUserId
           OR EXISTS (SELECT 1
                      FROM dbo.ufn_Person_Membership(p.PersonId, NULL) AS m
                      CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, m.ProjectId, 0) AS acc
                      WHERE acc.AccessLevel IS NOT NULL));
GO
