-- ADR-0089 §2.3: who may set or remove a person's time off, and read why they are away.
--   an Admin: anyone's; the person's own account: their own; a Manager of a live project the
--   person is on (dbo.ufn_Person_Membership) or holds a live to-do in: that person's.
-- The Manager level comes from dbo.ufn_AccessLevel_Resolve, as every access level does; the
-- person's projects only say which projects to ask about. @PersonId NULL (a statutory holiday)
-- is an Admin's alone.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Person_CanSetTimeOff
(
    @ActorRole   NVARCHAR(50),
    @ActorUserId INT,
    @PersonId    INT
)
RETURNS TABLE
AS
RETURN
    SELECT CanSet = CAST(CASE
        WHEN @ActorRole = N'Admin' THEN 1
        WHEN EXISTS (SELECT 1 FROM app.Person p
                     WHERE p.PersonId = @PersonId AND p.UserId = @ActorUserId AND p.IsDeleted = 0) THEN 1
        WHEN EXISTS (
            SELECT 1
            FROM (SELECT m.ProjectId FROM dbo.ufn_Person_Membership(@PersonId, NULL) AS m
                  UNION
                  SELECT t.ProjectId
                  FROM app.TodoItem AS t
                  JOIN app.Project AS pr ON pr.ProjectId = t.ProjectId AND pr.IsDeleted = 0
                  WHERE t.AssigneePersonId = @PersonId AND t.IsDeleted = 0) AS onProject
            CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, onProject.ProjectId, 0) AS a
            WHERE @PersonId IS NOT NULL AND a.AccessLevel = N'Manager') THEN 1
        ELSE 0 END AS BIT);
GO
