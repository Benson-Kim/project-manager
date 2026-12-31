-- ufn_TodoItem_PersonAccount — the account a person is reminded at about a project's to-do: their
-- linked account while it is active and has access to the project. No row otherwise.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_TodoItem_PersonAccount
(
    @PersonId  INT,
    @ProjectId INT
)
RETURNS TABLE
AS
RETURN
    SELECT u.UserId
    FROM app.Person AS p
    JOIN auth.[User] AS u ON u.UserId = p.UserId AND u.IsActive = 1 AND u.IsDeleted = 0
    JOIN auth.Role AS r ON r.RoleId = u.RoleId
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(r.[Name], u.UserId, @ProjectId, 1) AS acc
    WHERE p.PersonId = @PersonId AND p.IsDeleted = 0 AND acc.AccessLevel IS NOT NULL;
GO
