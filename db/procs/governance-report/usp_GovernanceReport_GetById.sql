-- usp_GovernanceReport_GetById — one governance report with its whole cover block.
-- Four result sets, in this order: the report (including BodyJson and SnapshotJson), its revision
--   history, its approvals and its distribution list. The editor and all three exports read them
--   together, so they are fetched together rather than in four round trips.
-- Project ownership check: @ActorUserId must reach the report's project at Viewer
--   (FORBIDDEN_ROW 50003). A report that does not exist is NOT_FOUND 50001, and so is an Internal
--   report asked for by an external member of its project (dbo.ufn_Visibility_CanSee).
-- Entity app.GovernanceReport (migration 121). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceReport_GetById
    @ReportId    INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ProjectId INT, @VisibilityScope VARCHAR(10);
    SELECT @ProjectId = ProjectId, @VisibilityScope = VisibilityScope FROM app.GovernanceReport
    WHERE ReportId = @ReportId AND IsDeleted = 0;

    IF @ProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (SELECT 1 FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, @VisibilityScope)
               WHERE CanSee = 0)
        THROW 50001, N'NOT_FOUND:Report not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer', @Permission = N'governance:read';

    SELECT g.ReportId,
           g.[ProjectId],
           p.[ProjectName],
           p.ProjectCode,
           g.ReportType,
           g.StageId,
           s.[Name] AS StageName,
           (SELECT w.KeyDeliverableId AS id, kd.KeyRequirement AS [name]
            FROM app.GovernanceReportWorkPackage AS w
            JOIN app.KeyDeliverable AS kd
              ON kd.KeyDeliverableId = w.KeyDeliverableId AND kd.IsDeleted = 0
            WHERE w.ReportId = g.ReportId
            ORDER BY w.SortOrder, w.KeyDeliverableId
            FOR JSON PATH) AS WorkPackagesJson,
           g.RiskIssueId,
           r.[Description] AS RiskIssueDescription,
           g.Title,
           g.DocumentNumber,
           g.VersionLabel,
           g.ReleaseState,
           g.OverallRag,
           g.VisibilityScope,
           g.ReportDate,
           g.PeriodStart,
           g.PeriodEnd,
           g.NextRevisionDate,
           g.AuthorUserId,
           g.AuthorName,
           g.OwnerName,
           g.OwnerPersonId,
           g.ClientName,
           g.DocumentLink,
           g.BodyJson,
           g.SnapshotJson,
           g.FinalizedAtUtc,
           g.FinalizedByUserId,
           g.CreatedAtUtc,
           g.UpdatedAtUtc,
           CAST(g.RowVer AS BIGINT) AS RowVer
    FROM app.GovernanceReport g
    JOIN app.Project p ON p.ProjectId = g.ProjectId
    LEFT JOIN app.ProjectStage s ON s.StageId = g.StageId AND s.IsDeleted = 0
    LEFT JOIN app.RiskIssue r ON r.RiskIssueId = g.RiskIssueId AND r.IsDeleted = 0
    WHERE g.ReportId = @ReportId;

    SELECT RevisionId,
           ReportId,
           RevisionDate,
           PreviousRevisionDate,
           SummaryOfChanges,
           ChangesMarked,
           VersionLabel,
           SortOrder
    FROM app.GovernanceReportRevision
    WHERE ReportId = @ReportId
    ORDER BY SortOrder ASC, RevisionId ASC;

    SELECT ApprovalId,
           ReportId,
           ApproverUserId,
           [Name],
           Title,
           SignatureText,
           ApprovalStatus,
           DateOfIssue,
           VersionLabel,
           SortOrder,
           PersonId
    FROM app.GovernanceReportApproval
    WHERE ReportId = @ReportId
    ORDER BY SortOrder ASC, ApprovalId ASC;

    SELECT DistributionId,
           ReportId,
           StakeholderId,
           [Name],
           Title,
           DateOfIssue,
           VersionLabel,
           SortOrder,
           PersonId
    FROM app.GovernanceReportDistribution
    WHERE ReportId = @ReportId
    ORDER BY SortOrder ASC, DistributionId ASC;
END;
GO
