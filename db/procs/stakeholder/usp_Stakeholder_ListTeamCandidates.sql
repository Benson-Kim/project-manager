-- usp_Stakeholder_ListTeamCandidates — team members a person picker may offer: on the team and not
-- yet a stakeholder of the project. Person ids and names only, for those who may add one by
-- picking (Contributor), so nobody is offered a choice that would be refused.
-- THROW 50001/50003 from usp_Project_AssertAccess.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Stakeholder_ListTeamCandidates
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'stakeholders:read', @AllowProjectless = 0;

    SELECT DISTINCT t.PersonId, t.DisplayName
    FROM dbo.ufn_Project_TeamPeople(@ProjectId) AS t
    WHERE NOT EXISTS (SELECT 1 FROM app.Stakeholder AS s
                      WHERE s.ProjectId = @ProjectId AND s.PersonId = t.PersonId AND s.IsDeleted = 0)
    ORDER BY t.DisplayName, t.PersonId;
END;
GO
