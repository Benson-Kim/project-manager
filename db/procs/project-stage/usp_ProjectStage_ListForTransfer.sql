-- usp_ProjectStage_ListForTransfer — every stage of a project, for a transfer file to be made from
--   (export) or matched against (import).
-- Deleted rows come back too, marked IsDeleted: an import has to recognise a row deleted here by its
--   ExportUid, so the file cannot bring it back. The export drops them; the importer reads them.
-- Row ids are for the importer's own writes in this database and are never put in a file; the file
--   refers to rows by ExportUid. GateDecisionId, the authorizer and the audit users do not travel.
-- Row-level access: dbo.usp_Project_AssertAccess on @ProjectId, Viewer (FORBIDDEN_ROW 50003).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectStage_ListForTransfer
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'governance:read', @AllowProjectless = 0;

    SELECT s.StageId,
           CAST(s.ExportUid AS NVARCHAR(36)) AS ExportUid,
           s.StageNumber,
           s.[Name],
           s.StageKind,
           s.[Status],
           s.PlannedStart,
           s.PlannedEnd,
           s.ActualStart,
           s.ActualEnd,
           s.BaselineBudget,
           s.Objectives,
           s.IsDeleted,
           ISNULL(s.UpdatedAtUtc, s.CreatedAtUtc) AS UpdatedAtUtc,
           CAST(s.RowVer AS BIGINT) AS RowVer
    FROM app.ProjectStage AS s
    WHERE s.ProjectId = @ProjectId
    ORDER BY s.StageId;
END;
GO
