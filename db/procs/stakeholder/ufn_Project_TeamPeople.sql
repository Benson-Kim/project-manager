-- ufn_Project_TeamPeople — the people on a project's team who can still be given work: a live team
-- row naming them (directly, or through their account), an active person and an active account.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Project_TeamPeople
(
    @ProjectId INT
)
RETURNS TABLE
AS
RETURN
    SELECT p.PersonId, p.DisplayName, p.Email, pa.PersonName
    FROM app.ProjectAssignee AS pa
    JOIN app.Person AS p
      ON p.PersonId = pa.PersonId OR (pa.PersonId IS NULL AND p.UserId = pa.UserId)
    WHERE pa.ProjectId = @ProjectId AND pa.IsDeleted = 0
      AND p.IsDeleted = 0 AND p.IsActive = 1
      AND NOT EXISTS (SELECT 1 FROM auth.[User] AS u
                      WHERE u.UserId = p.UserId AND (u.IsActive = 0 OR u.IsDeleted = 1));
GO
