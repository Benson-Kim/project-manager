-- usp_ProductDescription_Summary — the four tiles above the product register (ADR-0094), counted
--   over the whole project in one pass, so they read the same on every page and with any filter.
--   Total: live descriptions the actor can see. Approved and InQualityReview: by status.
--   Specialist, Management and Quality: by product type.
-- Row-level access: @ProjectId at Viewer with governance:read (dbo.usp_Project_AssertAccess ->
--   FORBIDDEN_ROW 50003); the same rows as usp_ProductDescription_List are counted.
-- Entity app.ProductDescription (migration 147). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProductDescription_Summary
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'governance:read', @AllowProjectless = 0;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SELECT COUNT(*) AS Total,
           ISNULL(SUM(CASE WHEN d.[Status] = N'Approved' THEN 1 ELSE 0 END), 0) AS Approved,
           ISNULL(SUM(CASE WHEN d.[Status] = N'In quality review' THEN 1 ELSE 0 END), 0) AS InQualityReview,
           ISNULL(SUM(CASE WHEN d.ProductType = N'Specialist' THEN 1 ELSE 0 END), 0) AS Specialist,
           ISNULL(SUM(CASE WHEN d.ProductType = N'Management' THEN 1 ELSE 0 END), 0) AS Management,
           ISNULL(SUM(CASE WHEN d.ProductType = N'Quality' THEN 1 ELSE 0 END), 0) AS Quality
    FROM app.ProductDescription AS d
    JOIN app.KeyDeliverable AS k
        ON k.KeyDeliverableId = d.KeyDeliverableId AND k.ProjectId = d.ProjectId AND k.IsDeleted = 0
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, k.ProjectId, k.VisibilityScope) AS vis
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, d.ProjectId, N'governance') AS cr
    WHERE d.ProjectId = @ProjectId
      AND d.IsDeleted = 0
      AND vis.CanSee = 1
      AND cr.CanRead = 1;
END;
GO
