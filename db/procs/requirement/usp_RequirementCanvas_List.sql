-- usp_RequirementCanvas_List — a project's canvases with how many items each shows (ADR-0061).
-- Row-level access: the project must be accessible at Viewer. A project holds few canvases, so the
--   list is not paged. NodeCount leaves out items deleted since they were revealed, and a canvas
--   filed under a deleted WBS item reads as unfiled. LanesJson is NULL unless the canvas is in swim
--   lane mode.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_RequirementCanvas_List
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'requirements:read', @AllowProjectless = 0;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT c.RequirementCanvasId,
           c.Name,
           CASE WHEN kd.KeyDeliverableId IS NOT NULL
                 AND EXISTS (SELECT 1 FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'key-deliverables') kcr WHERE kcr.CanRead = 1)
                 AND EXISTS (SELECT 1 FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, kd.VisibilityScope) kvis WHERE kvis.CanSee = 1)
                THEN kd.KeyDeliverableId END AS KeyDeliverableId,
           (SELECT COUNT(*)
            FROM app.RequirementCanvasNode AS n
            LEFT JOIN app.Requirement AS r
                ON r.RequirementId = n.RequirementId AND r.IsDeleted = 0
            LEFT JOIN app.KeyDeliverable AS k
                ON k.KeyDeliverableId = n.KeyDeliverableId AND k.IsDeleted = 0
               AND EXISTS (SELECT 1 FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'key-deliverables') kcr2 WHERE kcr2.CanRead = 1)
               AND EXISTS (SELECT 1 FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, k.VisibilityScope) kvis2 WHERE kvis2.CanSee = 1)
            WHERE n.RequirementCanvasId = c.RequirementCanvasId
              AND (r.RequirementId IS NOT NULL OR k.KeyDeliverableId IS NOT NULL)) AS NodeCount,
           CAST(c.RowVer AS BIGINT) AS RowVer,
           c.LanesJson
    FROM app.RequirementCanvas AS c
    LEFT JOIN app.KeyDeliverable AS kd
        ON kd.KeyDeliverableId = c.KeyDeliverableId AND kd.IsDeleted = 0
    WHERE c.ProjectId = @ProjectId AND c.IsDeleted = 0
    ORDER BY c.Name;
END;
GO
