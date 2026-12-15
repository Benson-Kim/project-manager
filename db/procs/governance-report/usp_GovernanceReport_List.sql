-- usp_GovernanceReport_List — paged/filtered list of a project's governance reports per ADR-0016.
--   Search columns: Title, DocumentNumber and AuthorName.
--   Sort whitelist: ReportDate, Title, ReportType, ReleaseState, DocumentNumber.
-- BodyJson and SnapshotJson are deliberately not returned here: a list page does not need the
--   authored content, and a project's documents together would be megabytes of it.
-- Row-level access: a supplied @ProjectId must be accessible (dbo.usp_Project_AssertAccess ->
--   FORBIDDEN_ROW 50003); a cross-project read (@ProjectId NULL) returns only rows of projects the
--   actor is assigned to (Admin sees all) and whose governance no per-person
--   override hides (dbo.ufn_Permission_CanRead). LIKE wildcards in @Search are escaped.
-- ActorAccess (ADR-0023) and ActorGrants / ActorRevokes (ADR-0024) of 'governance'.
-- Entity app.GovernanceReport (migration 121). Module: governance.
-- An Internal report is hidden from the project's external members (dbo.ufn_Visibility_CanSee).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_GovernanceReport_List
    @ActorUserId  INT,
    @ProjectId    INT           = NULL,
    @Search       NVARCHAR(100) = NULL,
    @SortBy       NVARCHAR(50)  = NULL,
    @SortDir      VARCHAR(4)    = 'desc',
    @Page         INT           = 1,
    @PageSize     INT           = 25,
    @ReportType   VARCHAR(4)    = NULL,
    @ReleaseState NVARCHAR(10)  = NULL,
    @StageId      INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    SET @Page     = CASE WHEN @Page IS NULL OR @Page < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN @PageSize IS NULL OR @PageSize < 1 THEN 1
                         WHEN @PageSize > 100 THEN 100 ELSE @PageSize END;
    SET @SortDir  = CASE WHEN LOWER(@SortDir) = 'asc' THEN 'asc' ELSE 'desc' END;

    IF @ProjectId IS NOT NULL
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer', @Permission = N'governance:read';

    IF @Search IS NOT NULL
        SET @Search = REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[');

    SELECT g.ReportId,
           g.[ProjectId],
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
           g.ClientName,
           g.DocumentLink,
           g.FinalizedAtUtc,
           g.FinalizedByUserId,
           g.CreatedAtUtc,
           g.UpdatedAtUtc,
           CAST(g.RowVer AS BIGINT) AS RowVer,
           acc.AccessLevel AS ActorAccess,
           ov.Grants AS ActorGrants,
           ov.Revokes AS ActorRevokes,
           TotalCount = COUNT(*) OVER ()
    FROM app.GovernanceReport g
    LEFT JOIN app.ProjectStage s ON s.StageId = g.StageId AND s.IsDeleted = 0
    LEFT JOIN app.RiskIssue r ON r.RiskIssueId = g.RiskIssueId AND r.IsDeleted = 0
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, g.ProjectId, 0) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, g.ProjectId, N'governance') cr
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, g.ProjectId, g.VisibilityScope) vis
    OUTER APPLY dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, g.ProjectId, N'governance') ov
    WHERE g.IsDeleted = 0
      AND vis.CanSee = 1
      AND (@ProjectId IS NULL OR g.ProjectId = @ProjectId)
      AND (@ReportType IS NULL OR g.ReportType = @ReportType)
      AND (@ReleaseState IS NULL OR g.ReleaseState = @ReleaseState)
      AND (@StageId IS NULL OR g.StageId = @StageId)
      AND (@Search IS NULL OR g.Title LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR g.DocumentNumber LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR g.AuthorName LIKE N'%' + @Search + N'%' ESCAPE N'\')
      AND (@ProjectId IS NOT NULL OR acc.AccessLevel IS NOT NULL)
      AND cr.CanRead = 1
    ORDER BY
        CASE WHEN @SortBy = N'ReportDate' AND @SortDir = 'asc'  THEN g.ReportDate END ASC,
        CASE WHEN @SortBy = N'ReportDate' AND @SortDir = 'desc' THEN g.ReportDate END DESC,
        CASE WHEN @SortBy = N'Title' AND @SortDir = 'asc'  THEN g.Title END ASC,
        CASE WHEN @SortBy = N'Title' AND @SortDir = 'desc' THEN g.Title END DESC,
        CASE WHEN @SortBy = N'ReportType' AND @SortDir = 'asc'  THEN g.ReportType END ASC,
        CASE WHEN @SortBy = N'ReportType' AND @SortDir = 'desc' THEN g.ReportType END DESC,
        CASE WHEN @SortBy = N'ReleaseState' AND @SortDir = 'asc'  THEN g.ReleaseState END ASC,
        CASE WHEN @SortBy = N'ReleaseState' AND @SortDir = 'desc' THEN g.ReleaseState END DESC,
        CASE WHEN @SortBy = N'DocumentNumber' AND @SortDir = 'asc'  THEN g.DocumentNumber END ASC,
        CASE WHEN @SortBy = N'DocumentNumber' AND @SortDir = 'desc' THEN g.DocumentNumber END DESC,
        g.ReportId DESC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
