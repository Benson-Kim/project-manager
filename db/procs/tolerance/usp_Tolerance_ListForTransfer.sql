-- usp_Tolerance_ListForTransfer — every tolerance of a project, for a transfer file to be made from
--   (export) or matched against (import).
-- Deleted rows come back too, marked IsDeleted: an import has to recognise a row deleted here by its
--   ExportUid, so the file cannot bring it back. The export drops them; the importer reads them.
-- The stage a tolerance sits at and the deliverable it covers travel by their own ExportUid, never
--   by id, so the importing database resolves them against its own rows.
-- Row-level access: dbo.usp_Project_AssertAccess on @ProjectId, Viewer (FORBIDDEN_ROW 50003).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Tolerance_ListForTransfer
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'governance:read', @AllowProjectless = 0;

    SELECT t.ToleranceId,
           CAST(t.ExportUid AS NVARCHAR(36)) AS ExportUid,
           CAST(s.ExportUid AS NVARCHAR(36)) AS StageExportUid,
           CAST(k.ExportUid AS NVARCHAR(36)) AS DeliverableExportUid,
           t.TimePlusDays,
           t.TimeMinusDays,
           t.CostPlusPct,
           t.CostMinusPct,
           t.CostPlusAmount,
           t.CostMinusAmount,
           t.ScopeTolerance,
           t.QualityTolerance,
           t.RiskTolerance,
           t.BenefitTolerance,
           t.ManualStatus,
           t.StatusNotes,
           t.IsDeleted,
           ISNULL(t.UpdatedAtUtc, t.CreatedAtUtc) AS UpdatedAtUtc,
           CAST(t.RowVer AS BIGINT) AS RowVer
    FROM app.Tolerance AS t
    LEFT JOIN app.ProjectStage AS s
        ON s.StageId = t.StageId AND s.ProjectId = t.ProjectId
    LEFT JOIN app.KeyDeliverable AS k
        ON k.KeyDeliverableId = t.KeyDeliverableId AND k.ProjectId = t.ProjectId
    WHERE t.ProjectId = @ProjectId
    ORDER BY t.ToleranceId;
END;
GO
