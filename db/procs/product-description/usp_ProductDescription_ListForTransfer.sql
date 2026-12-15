-- usp_ProductDescription_ListForTransfer — every product description of a project, for a transfer
--   file to be made from (export) or matched against (import) (ADR-0094).
-- Deleted rows come back too, marked IsDeleted: an import has to recognise a row deleted here by its
--   ExportUid, so the file cannot bring it back. The export drops them; the importer reads them.
-- The product and the stage travel by their own ExportUid, never by id. The owner and the approver
--   have no key that crosses, so they do not travel; their columns come back all the same,
--   unexported, so an import writes them straight back and never strips them here.
-- A description of a product Internal to someone who may not see it is left out, as the plan
--   leaves the product out.
-- Row-level access: dbo.usp_Project_AssertAccess on @ProjectId, Viewer (FORBIDDEN_ROW 50003).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProductDescription_ListForTransfer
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

    SELECT d.ProductDescriptionId,
           CAST(d.ExportUid AS NVARCHAR(36)) AS ExportUid,
           CAST(k.ExportUid AS NVARCHAR(36)) AS DeliverableExportUid,
           CAST(s.ExportUid AS NVARCHAR(36)) AS StageExportUid,
           d.ProductType,
           d.QualityMethod,
           d.TargetDate,
           d.[Status],
           d.AcceptanceCriteria,
           d.OwnerPersonId,
           d.OwnerName,
           d.ApproverPersonId,
           d.ApproverName,
           d.IsDeleted,
           ISNULL(d.UpdatedAtUtc, d.CreatedAtUtc) AS UpdatedAtUtc,
           CAST(d.RowVer AS BIGINT) AS RowVer
    FROM app.ProductDescription AS d
    JOIN app.KeyDeliverable AS k
        ON k.KeyDeliverableId = d.KeyDeliverableId AND k.ProjectId = d.ProjectId
    LEFT JOIN app.ProjectStage AS s
        ON s.StageId = d.StageId AND s.ProjectId = d.ProjectId
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, k.ProjectId, k.VisibilityScope) AS vis
    WHERE d.ProjectId = @ProjectId
      AND vis.CanSee = 1
    ORDER BY d.ProductDescriptionId;
END;
GO
