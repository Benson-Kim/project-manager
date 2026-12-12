-- usp_Stakeholder_GetUsage — what a stakeholder still holds before they are removed (ADR-0083):
-- one row per register with open work pointing at them (dbo.ufn_Stakeholder_Usage). The delete
-- dialog reads it to ask for a replacement. Viewer on the row's project, overridable by a
-- per-person read denial of the stakeholder register. THROW 50001 when the row is gone.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Stakeholder_GetUsage
    @ActorUserId   INT,
    @StakeholderId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @RowProjectId INT;
    SELECT @RowProjectId = ProjectId
    FROM app.Stakeholder WHERE StakeholderId = @StakeholderId AND IsDeleted = 0;
    IF @RowProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Stakeholder not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'stakeholders:read', @AllowProjectless = 0;

    SELECT u.EntityName, u.UsageCount
    FROM dbo.ufn_Stakeholder_Usage(@StakeholderId) AS u
    ORDER BY u.EntityName;
END;
GO
