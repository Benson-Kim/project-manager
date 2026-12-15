-- usp_GovernanceReport_ListForTransfer — every governance report of a project, for a transfer file
--   to be made from (export) or matched against (import).
-- Deleted rows come back too, marked IsDeleted: an import has to recognise a row deleted here by its
--   ExportUid, so the file cannot bring it back. The export drops them; the importer reads them.
-- The stage and the work packages travel by their own ExportUid; WorkPackageExportUidsJson is the
--   work packages' keys as a JSON array, in the order the author picked them (migration 126). The author, the finaliser, the
--   approving user, the stakeholder a copy goes to and the issue a report answers have no key that
--   crosses, so they do not travel; the names written on the cover do, because they are the
--   document's own text. The issue's id comes back all the same, unexported: an import writes it
--   straight back, so bringing a file in cannot quietly cut the report loose from it.
-- Second, third and fourth result sets: the revision, approval and distribution rows of the cover,
--   each in its own SortOrder and named by its report's ExportUid, because they belong to one
--   report and carry no key of their own.
-- Row-level access: dbo.usp_Project_AssertAccess on @ProjectId, Viewer (FORBIDDEN_ROW 50003).
--   An Internal report, and its cover rows, never reach an external member (dbo.ufn_Visibility_CanSee).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceReport_ListForTransfer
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

    SELECT g.ReportId,
           CAST(g.ExportUid AS NVARCHAR(36)) AS ExportUid,
           g.ReportType,
           g.OverallRag,
           g.VisibilityScope,
           CAST(s.ExportUid AS NVARCHAR(36)) AS StageExportUid,
           (SELECT CAST(k.ExportUid AS NVARCHAR(36)) AS uid
            FROM app.GovernanceReportWorkPackage AS w
            JOIN app.KeyDeliverable AS k
              ON k.KeyDeliverableId = w.KeyDeliverableId AND k.ProjectId = g.ProjectId
            WHERE w.ReportId = g.ReportId
            ORDER BY w.SortOrder, w.KeyDeliverableId
            FOR JSON PATH) AS WorkPackageExportUidsJson,
           g.Title,
           g.DocumentNumber,
           g.VersionLabel,
           g.ReleaseState,
           g.ReportDate,
           g.PeriodStart,
           g.PeriodEnd,
           g.NextRevisionDate,
           g.AuthorName,
           g.OwnerName,
           g.ClientName,
           g.DocumentLink,
           g.BodyJson,
           g.SnapshotJson,
           g.RiskIssueId,
           g.IsDeleted,
           ISNULL(g.UpdatedAtUtc, g.CreatedAtUtc) AS UpdatedAtUtc,
           CAST(g.RowVer AS BIGINT) AS RowVer
    FROM app.GovernanceReport AS g
    LEFT JOIN app.ProjectStage AS s
        ON s.StageId = g.StageId AND s.ProjectId = g.ProjectId
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, g.ProjectId, g.VisibilityScope) vis
    WHERE g.ProjectId = @ProjectId
      AND vis.CanSee = 1
    ORDER BY g.ReportId;

    SELECT CAST(g.ExportUid AS NVARCHAR(36)) AS ReportExportUid,
           r.RevisionDate,
           r.PreviousRevisionDate,
           r.SummaryOfChanges,
           r.ChangesMarked,
           r.VersionLabel
    FROM app.GovernanceReportRevision AS r
    JOIN app.GovernanceReport AS g ON g.ReportId = r.ReportId
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, g.ProjectId, g.VisibilityScope) vis
    WHERE g.ProjectId = @ProjectId
      AND vis.CanSee = 1
    ORDER BY g.ReportId, r.SortOrder, r.RevisionId;

    SELECT CAST(g.ExportUid AS NVARCHAR(36)) AS ReportExportUid,
           a.[Name],
           a.Title,
           a.SignatureText,
           a.ApprovalStatus,
           a.DateOfIssue,
           a.VersionLabel
    FROM app.GovernanceReportApproval AS a
    JOIN app.GovernanceReport AS g ON g.ReportId = a.ReportId
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, g.ProjectId, g.VisibilityScope) vis
    WHERE g.ProjectId = @ProjectId
      AND vis.CanSee = 1
    ORDER BY g.ReportId, a.SortOrder, a.ApprovalId;

    SELECT CAST(g.ExportUid AS NVARCHAR(36)) AS ReportExportUid,
           d.[Name],
           d.Title,
           d.DateOfIssue,
           d.VersionLabel
    FROM app.GovernanceReportDistribution AS d
    JOIN app.GovernanceReport AS g ON g.ReportId = d.ReportId
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, g.ProjectId, g.VisibilityScope) vis
    WHERE g.ProjectId = @ProjectId
      AND vis.CanSee = 1
    ORDER BY g.ReportId, d.SortOrder, d.DistributionId;
END;
GO
