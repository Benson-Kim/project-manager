-- usp_GovernanceReport_ListPortfolio — the governance documents the actor has a part in, across
--   every project they can reach. This is what the global /reports hub's second tab reads.
-- No @ProjectId: dbo.ufn_AccessLevel_Resolve with acc.AccessLevel IS NOT NULL, and
--   dbo.ufn_Permission_CanRead for a per-person governance override, are the whole filter, so a
--   project the actor cannot reach or read contributes nothing, and p.IsDeleted = 0
--   keeps deleted projects out.
-- Returns a report when the actor wrote it or when the approvals table names them. PendingForMe
--   is 1 where an approval of theirs is still Pending, which is what the tab sorts to the top.
-- BodyJson and SnapshotJson are not returned: the hub lists documents, it does not render them.
-- Entity app.GovernanceReport (migration 121). Module: governance.
-- An Internal report is hidden from the project's external members (dbo.ufn_Visibility_CanSee).
-- A project run without PRINCE2 lists its status packs only, as its own reports page does.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceReport_ListPortfolio
    @ActorUserId  INT,
    @Search       NVARCHAR(100) = NULL,
    @ReportType   VARCHAR(4)    = NULL,
    @ReleaseState NVARCHAR(10)  = NULL,
    @Page         INT           = 1,
    @PageSize     INT           = 25
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    SET @Page     = CASE WHEN @Page IS NULL OR @Page < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN @PageSize IS NULL OR @PageSize < 1 THEN 1
                         WHEN @PageSize > 100 THEN 100 ELSE @PageSize END;

    IF @Search IS NOT NULL
        SET @Search = REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[');

    SELECT g.ReportId,
           g.[ProjectId],
           p.[ProjectName],
           g.ReportType,
           g.Title,
           g.DocumentNumber,
           g.VersionLabel,
           g.ReleaseState,
           g.OverallRag,
           g.VisibilityScope,
           g.ReportDate,
           g.PeriodStart,
           g.PeriodEnd,
           g.AuthorUserId,
           g.AuthorName,
           g.FinalizedAtUtc,
           CAST(CASE WHEN g.AuthorUserId = @ActorUserId THEN 1 ELSE 0 END AS BIT) AS AuthoredByMe,
           CAST(CASE WHEN mine.PendingCount > 0 THEN 1 ELSE 0 END AS BIT) AS PendingForMe,
           ISNULL(tally.PendingCount, 0) AS PendingApprovals,
           ISNULL(tally.ApprovedCount, 0) AS RecordedApprovals,
           TotalCount = COUNT(*) OVER ()
    FROM app.GovernanceReport g
    JOIN app.Project p ON p.ProjectId = g.ProjectId AND p.IsDeleted = 0
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, g.ProjectId, 0) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, g.ProjectId, N'governance') cr
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, g.ProjectId, g.VisibilityScope) vis
    OUTER APPLY (
        SELECT COUNT(*) AS PendingCount
        FROM app.GovernanceReportApproval a
        WHERE a.ReportId = g.ReportId
          AND a.ApproverUserId = @ActorUserId
          AND a.ApprovalStatus = N'Pending') AS mine
    OUTER APPLY (
        SELECT SUM(CASE WHEN a.ApprovalStatus = N'Pending' THEN 1 ELSE 0 END) AS PendingCount,
               SUM(CASE WHEN a.ApprovalStatus = N'Approved' THEN 1 ELSE 0 END) AS ApprovedCount
        FROM app.GovernanceReportApproval a
        WHERE a.ReportId = g.ReportId) AS tally
    WHERE g.IsDeleted = 0
      AND vis.CanSee = 1
      AND (p.GovernanceMode = N'PRINCE2' OR g.ReportType = 'PSR')
      AND acc.AccessLevel IS NOT NULL
      AND cr.CanRead = 1
      AND (g.AuthorUserId = @ActorUserId
           OR EXISTS (SELECT 1 FROM app.GovernanceReportApproval a
                      WHERE a.ReportId = g.ReportId AND a.ApproverUserId = @ActorUserId))
      AND (@ReportType IS NULL OR g.ReportType = @ReportType)
      AND (@ReleaseState IS NULL OR g.ReleaseState = @ReleaseState)
      AND (@Search IS NULL OR g.Title LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR g.DocumentNumber LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR p.[ProjectName] LIKE N'%' + @Search + N'%' ESCAPE N'\')
    ORDER BY CASE WHEN mine.PendingCount > 0 THEN 0 ELSE 1 END ASC,
             g.ReportDate DESC,
             g.ReportId DESC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
