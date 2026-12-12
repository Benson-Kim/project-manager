-- usp_ProjectBenefit_ListForTransfer — every benefit of a project, for a transfer file to be made
--   from (export) or matched against (import).
-- Deleted rows come back too, marked IsDeleted: an import has to recognise a row deleted here by its
--   ExportUid, so the file cannot bring it back. The export drops them; the importer reads them.
-- The objective and the owning stakeholder have no key that crosses, so they do not travel. Their
--   ids come back all the same, unexported: an import writes them straight back, so bringing a file
--   in cannot quietly strip a benefit of what it is tied to here.
-- Row-level access: dbo.usp_Project_AssertAccess on @ProjectId, Viewer (FORBIDDEN_ROW 50003).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectBenefit_ListForTransfer
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'governance:read', @AllowProjectless = 0;

    SELECT b.BenefitId,
           CAST(b.ExportUid AS NVARCHAR(36)) AS ExportUid,
           b.Title,
           b.Category,
           b.BaselineValue,
           b.TargetValue,
           b.AchievedToDate,
           b.ResidualExpected,
           b.NetBenefitNotes,
           b.MeasurementMethod,
           b.NextReviewDate,
           b.[Status],
           b.ObjectiveId,
           b.OwnerStakeholderId,
           b.IsDeleted,
           ISNULL(b.UpdatedAtUtc, b.CreatedAtUtc) AS UpdatedAtUtc,
           CAST(b.RowVer AS BIGINT) AS RowVer
    FROM app.ProjectBenefit AS b
    WHERE b.ProjectId = @ProjectId
    ORDER BY b.BenefitId;
END;
GO
