-- usp_Requirement_ListForTransfer — every requirement of a project, for a transfer file to be made
--   from (export) or matched against (import).
-- Deleted rows come back too, marked IsDeleted: an import has to recognise a row deleted here by its
--   ExportUid, so the file cannot bring it back. The export drops them; the importer reads them.
-- Row ids and the owner id are for the importer's own writes in this database and are never put in a
--   file; the file refers to rows by ExportUid.
-- Second result set: the "validates" links between live requirements, as ExportUid pairs.
-- Row-level access: dbo.usp_Project_AssertAccess on @ProjectId, Viewer (FORBIDDEN_ROW 50003).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Requirement_ListForTransfer
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'requirements:read', @AllowProjectless = 0;

    SELECT r.RequirementId,
           CAST(r.ExportUid AS NVARCHAR(36)) AS ExportUid,
           CAST(p.ExportUid AS NVARCHAR(36)) AS ParentExportUid,
           r.RequirementType,
           r.Number,
           r.Requirement,
           r.IsMet,
           r.MoSCoW,
           r.AcceptanceCriteria,
           r.EstimateDays,
           r.OwnerStakeholderId,
           r.IsDeleted,
           r.CreatedAtUtc,
           ISNULL(r.UpdatedAtUtc, r.CreatedAtUtc) AS UpdatedAtUtc,
           CAST(r.RowVer AS BIGINT) AS RowVer
    FROM app.Requirement AS r
    LEFT JOIN app.Requirement AS p
        ON p.RequirementId = r.ParentRequirementId AND p.ProjectId = r.ProjectId
    WHERE r.ProjectId = @ProjectId
    ORDER BY r.RequirementId;

    SELECT CAST(r.ExportUid AS NVARCHAR(36)) AS ExportUid,
           CAST(v.ExportUid AS NVARCHAR(36)) AS ValidatesExportUid
    FROM app.RequirementTrace AS t
    JOIN app.Requirement AS r ON r.RequirementId = t.RequirementId AND r.ProjectId = t.ProjectId
    JOIN app.Requirement AS v ON v.RequirementId = t.ValidatesRequirementId AND v.ProjectId = t.ProjectId
    WHERE t.ProjectId = @ProjectId AND r.IsDeleted = 0 AND v.IsDeleted = 0
      AND t.LinkStatus <> 'Retired'
    ORDER BY r.RequirementId, v.RequirementId;
END;
GO
