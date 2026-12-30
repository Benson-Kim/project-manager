-- usp_Stakeholder_GetTeamCandidate — one team member's details for a new register entry.
-- THROW 50001 for anyone who is not on the team, 50003 from usp_Project_AssertAccess.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Stakeholder_GetTeamCandidate
    @ProjectId   INT,
    @PersonId    INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'stakeholders:create', @AllowProjectless = 0;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    IF NOT EXISTS (SELECT 1 FROM dbo.ufn_Project_TeamPeople(@ProjectId) WHERE PersonId = @PersonId)
        THROW 50001, N'NOT_FOUND:That person is not on the project team', 1;

    SELECT PersonId, FirstName, LastName, Email, Department, RoleTitle
    FROM dbo.ufn_Project_TeamPersonDetails(@ProjectId, @PersonId, @ActorRole, @ActorUserId);
END;
GO
