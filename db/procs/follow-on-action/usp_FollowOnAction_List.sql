-- usp_FollowOnAction_List — paged/filtered list of a project's follow-on actions per ADR-0016.
--   Search columns: Title, Status and the owner the action was handed to.
--   Sort whitelist: Title, Status, TargetDate, AssignedOwner.
-- Row-level access: a supplied @ProjectId must be accessible (dbo.usp_Project_AssertAccess ->
--   FORBIDDEN_ROW 50003); a cross-project read (@ProjectId NULL) returns only rows of projects the
--   actor is assigned to (Admin sees all) and whose governance no per-person
--   override hides (dbo.ufn_Permission_CanRead). LIKE wildcards in @Search are escaped.
-- ActorAccess (ADR-0023) and ActorGrants / ActorRevokes (ADR-0024) of 'governance'.
-- Entity app.FollowOnAction (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FollowOnAction_List
    @ActorUserId INT,
    @ProjectId   INT           = NULL,
    @Search      NVARCHAR(100) = NULL,
    @SortBy      NVARCHAR(50)  = NULL,
    @SortDir     VARCHAR(4)    = 'asc',
    @Page        INT           = 1,
    @PageSize    INT           = 25,
    @Status      NVARCHAR(30)  = NULL,
    @StageId     INT           = NULL,
    @RiskIssueId INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    SET @Page     = CASE WHEN @Page IS NULL OR @Page < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN @PageSize IS NULL OR @PageSize < 1 THEN 1
                         WHEN @PageSize > 100 THEN 100 ELSE @PageSize END;
    SET @SortDir  = CASE WHEN LOWER(@SortDir) = 'desc' THEN 'desc' ELSE 'asc' END;

    IF @ProjectId IS NOT NULL
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer', @Permission = N'governance:read';

    IF @Search IS NOT NULL
        SET @Search = REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[');

    SELECT f.FollowOnActionId,
           f.[ProjectId],
           f.StageId,
           s.[Name] AS StageName,
           f.RiskIssueId,
           r.[Description] AS IssueDescription,
           f.Title,
           f.[Description],
           f.AssignedOwner,
           f.TargetDate,
           f.[Status],
           f.HandoverNotes,
           f.CreatedAtUtc,
           f.UpdatedAtUtc,
           CAST(f.RowVer AS BIGINT) AS RowVer,
           acc.AccessLevel AS ActorAccess,
           ov.Grants AS ActorGrants,
           ov.Revokes AS ActorRevokes,
           TotalCount = COUNT(*) OVER (),
           f.OwnerPersonId
    FROM app.FollowOnAction f
    LEFT JOIN app.ProjectStage s ON s.StageId = f.StageId AND s.IsDeleted = 0
    LEFT JOIN app.RiskIssue r ON r.RiskIssueId = f.RiskIssueId AND r.IsDeleted = 0
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, f.ProjectId, 0) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, f.ProjectId, N'governance') cr
    OUTER APPLY dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, f.ProjectId, N'governance') ov
    WHERE f.IsDeleted = 0
      AND (@ProjectId IS NULL OR f.ProjectId = @ProjectId)
      AND (@Status IS NULL OR f.[Status] = @Status)
      AND (@StageId IS NULL OR f.StageId = @StageId)
      AND (@RiskIssueId IS NULL OR f.RiskIssueId = @RiskIssueId)
      AND (@Search IS NULL OR f.Title LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR f.[Status] LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR f.AssignedOwner LIKE N'%' + @Search + N'%' ESCAPE N'\')
      AND (@ProjectId IS NOT NULL OR acc.AccessLevel IS NOT NULL)
      AND cr.CanRead = 1
    ORDER BY
        CASE WHEN @SortBy = N'Title' AND @SortDir = 'asc'  THEN f.Title END ASC,
        CASE WHEN @SortBy = N'Title' AND @SortDir = 'desc' THEN f.Title END DESC,
        CASE WHEN @SortBy = N'Status' AND @SortDir = 'asc'  THEN f.[Status] END ASC,
        CASE WHEN @SortBy = N'Status' AND @SortDir = 'desc' THEN f.[Status] END DESC,
        CASE WHEN @SortBy = N'TargetDate' AND @SortDir = 'asc'  THEN f.TargetDate END ASC,
        CASE WHEN @SortBy = N'TargetDate' AND @SortDir = 'desc' THEN f.TargetDate END DESC,
        CASE WHEN @SortBy = N'AssignedOwner' AND @SortDir = 'asc'  THEN f.AssignedOwner END ASC,
        CASE WHEN @SortBy = N'AssignedOwner' AND @SortDir = 'desc' THEN f.AssignedOwner END DESC,
        f.FollowOnActionId ASC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
