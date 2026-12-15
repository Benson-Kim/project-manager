-- usp_ProjectBaseline_GetById — the plan a baseline froze (migration 131): one row per deliverable it
-- holds, with the dates, effort, budget and progress it had then, for the Gantt's grey bars and the
-- start and finish variance. An item the actor may not see now (ufn_Visibility_CanSee) is left out,
-- as the Gantt leaves it out; an item deleted since is still returned, so the variance can say it
-- went. PlannedHours and PlannedBudget are NULL on an item that had sub-items (IsSummary = 1).
-- Row-level access: Viewer + key-deliverables:read on the baseline's project
--   (dbo.usp_Project_AssertAccess, FORBIDDEN_ROW 50003; Admin bypass); NOT_FOUND when the baseline,
--   or its project, is gone.
-- Entity app.KeyDeliverableBaseline. Module: key-deliverables (#9).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectBaseline_GetById
    @ProjectBaselineId INT,
    @ActorUserId       INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ProjectId INT;
    SELECT @ProjectId = b.ProjectId
    FROM app.ProjectBaseline AS b
    JOIN app.Project AS p ON p.ProjectId = b.ProjectId AND p.IsDeleted = 0
    WHERE b.ProjectBaselineId = @ProjectBaselineId AND b.IsDeleted = 0;
    IF @ProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Baseline not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'key-deliverables:read';

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT kb.ProjectBaselineId,
           kb.KeyDeliverableId,
           kb.PlannedStart,
           kb.PlannedEnd,
           kb.PlannedHours,
           kb.PlannedBudget,
           kb.IsMilestone,
           kb.IsSummary,
           kb.PercentComplete,
           kd.IsDeleted AS IsDeletedSince
    FROM app.KeyDeliverableBaseline AS kb
    JOIN app.KeyDeliverable AS kd
        ON kd.KeyDeliverableId = kb.KeyDeliverableId AND kd.ProjectId = @ProjectId
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, kd.ProjectId, kd.VisibilityScope) AS vis
    WHERE kb.ProjectBaselineId = @ProjectBaselineId
      AND vis.CanSee = 1
    ORDER BY kb.KeyDeliverableId;
END;
GO
