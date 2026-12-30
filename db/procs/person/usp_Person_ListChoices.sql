-- usp_Person_ListChoices — everyone the actor may pick by name, with what tells namesakes apart.
-- Deliberately unpaged: a picker that stopped short could hide the namesake a save asks for.
-- Who is listed and whose email is read are dbo.ufn_Person_Directory's rule.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Person_ListChoices
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT d.PersonId, d.DisplayName, d.Email, d.IsActive, d.RoleTitle, d.Department
    FROM dbo.ufn_Person_Directory(@ActorRole, @ActorUserId) AS d
    ORDER BY d.DisplayName, d.PersonId;
END;
GO
