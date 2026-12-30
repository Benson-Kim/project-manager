-- usp_QualityRecord_ListForTransfer — every quality record of a project, for a transfer file to be
--   made from (export) or matched against (import).
-- Deleted rows come back too, marked IsDeleted: an import has to recognise a row deleted here by its
--   ExportUid, so the file cannot bring it back. The export drops them; the importer reads them.
-- The product checked and the stage travel by their own ExportUid, never by id. The reviewer, the
--   approver, the off-specification issue and the evidence file have no key that crosses, so they
--   do not travel at all. Their ids come back all the same, unexported: an import writes them
--   straight back, so bringing a file in cannot quietly strip a record of what it is tied to here.
-- A check against a deliverable Internal to someone who may not see it is left out, as the plan
--   leaves the deliverable out.
-- Row-level access: dbo.usp_Project_AssertAccess on @ProjectId, Viewer (FORBIDDEN_ROW 50003).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_QualityRecord_ListForTransfer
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

    SELECT q.QualityRecordId,
           CAST(q.ExportUid AS NVARCHAR(36)) AS ExportUid,
           CAST(k.ExportUid AS NVARCHAR(36)) AS DeliverableExportUid,
           CAST(s.ExportUid AS NVARCHAR(36)) AS StageExportUid,
           q.QualityMethod,
           q.QualityCriteria,
           q.PlannedDate,
           q.CompletedDate,
           q.[Result],
           q.ApprovalDate,
           q.ApprovalNotes,
           q.ReviewerStakeholderId,
           q.OffSpecIssueId,
           q.EvidenceAttachmentId,
           q.IsDeleted,
           ISNULL(q.UpdatedAtUtc, q.CreatedAtUtc) AS UpdatedAtUtc,
           CAST(q.RowVer AS BIGINT) AS RowVer
    FROM app.QualityRecord AS q
    JOIN app.KeyDeliverable AS k
        ON k.KeyDeliverableId = q.KeyDeliverableId AND k.ProjectId = q.ProjectId
    LEFT JOIN app.ProjectStage AS s
        ON s.StageId = q.StageId AND s.ProjectId = q.ProjectId
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, k.ProjectId, k.VisibilityScope) AS vis
    WHERE q.ProjectId = @ProjectId
      AND vis.CanSee = 1
    ORDER BY q.QualityRecordId;
END;
GO
