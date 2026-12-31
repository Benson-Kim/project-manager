-- usp_QualityRecord_List — paged/filtered list of a project's quality checks per ADR-0016.
--   Search columns: QualityMethod, Result and the product the check is against.
--   Sort whitelist: PlannedDate, CompletedDate, Result, QualityMethod, ProductName.
-- Row-level access: a supplied @ProjectId must be accessible (dbo.usp_Project_AssertAccess ->
--   FORBIDDEN_ROW 50003); a cross-project read (@ProjectId NULL) returns only rows of projects the
--   actor is assigned to (Admin sees all) and whose governance no per-person
--   override hides (dbo.ufn_Permission_CanRead). LIKE wildcards in @Search are escaped.
--   A check against a deliverable Internal to someone who may not see it is left out.
-- ActorAccess (ADR-0023) and ActorGrants / ActorRevokes (ADR-0024) of 'governance'.
-- Entity app.QualityRecord (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_QualityRecord_List
    @ActorUserId      INT,
    @ProjectId        INT           = NULL,
    @Search           NVARCHAR(100) = NULL,
    @SortBy           NVARCHAR(50)  = NULL,
    @SortDir          VARCHAR(4)    = 'asc',
    @Page             INT           = 1,
    @PageSize         INT           = 25,
    @Result           NVARCHAR(30)  = NULL,
    @StageId          INT           = NULL,
    @KeyDeliverableId INT           = NULL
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

    SELECT q.QualityRecordId,
           q.[ProjectId],
           q.KeyDeliverableId,
           k.[KeyRequirement] AS ProductName,
           q.StageId,
           s.[Name] AS StageName,
           q.QualityMethod,
           q.QualityCriteria,
           q.PlannedDate,
           q.CompletedDate,
           q.ReviewerStakeholderId,
           LTRIM(RTRIM(ISNULL(rv.FirstName, N'') + N' ' + ISNULL(rv.LastName, N''))) AS ReviewerName,
           q.ApproverStakeholderId,
           LTRIM(RTRIM(ISNULL(ap.FirstName, N'') + N' ' + ISNULL(ap.LastName, N''))) AS ApproverName,
           q.[Result],
           q.ApprovalDate,
           q.ApprovalNotes,
           q.OffSpecIssueId,
           q.EvidenceAttachmentId,
           q.CreatedAtUtc,
           q.UpdatedAtUtc,
           CAST(q.RowVer AS BIGINT) AS RowVer,
           acc.AccessLevel AS ActorAccess,
           ov.Grants AS ActorGrants,
           ov.Revokes AS ActorRevokes,
           TotalCount = COUNT(*) OVER ()
    FROM app.QualityRecord q
    JOIN app.KeyDeliverable k ON k.KeyDeliverableId = q.KeyDeliverableId
    LEFT JOIN app.ProjectStage s ON s.StageId = q.StageId AND s.IsDeleted = 0
    LEFT JOIN app.Stakeholder rv ON rv.StakeholderId = q.ReviewerStakeholderId AND rv.IsDeleted = 0
    LEFT JOIN app.Stakeholder ap ON ap.StakeholderId = q.ApproverStakeholderId AND ap.IsDeleted = 0
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, k.ProjectId, k.VisibilityScope) AS vis
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, q.ProjectId, 0) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, q.ProjectId, N'governance') cr
    OUTER APPLY dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, q.ProjectId, N'governance') ov
    WHERE q.IsDeleted = 0
      AND (@ProjectId IS NULL OR q.ProjectId = @ProjectId)
      AND (@Result IS NULL OR q.[Result] = @Result)
      AND (@StageId IS NULL OR q.StageId = @StageId)
      AND (@KeyDeliverableId IS NULL OR q.KeyDeliverableId = @KeyDeliverableId)
      AND (@Search IS NULL OR q.QualityMethod LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR q.[Result] LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR k.[KeyRequirement] LIKE N'%' + @Search + N'%' ESCAPE N'\')
      AND (@ProjectId IS NOT NULL OR acc.AccessLevel IS NOT NULL)
      AND cr.CanRead = 1
      AND vis.CanSee = 1
    ORDER BY
        CASE WHEN @SortBy = N'PlannedDate' AND @SortDir = 'asc'  THEN q.PlannedDate END ASC,
        CASE WHEN @SortBy = N'PlannedDate' AND @SortDir = 'desc' THEN q.PlannedDate END DESC,
        CASE WHEN @SortBy = N'CompletedDate' AND @SortDir = 'asc'  THEN q.CompletedDate END ASC,
        CASE WHEN @SortBy = N'CompletedDate' AND @SortDir = 'desc' THEN q.CompletedDate END DESC,
        CASE WHEN @SortBy = N'Result' AND @SortDir = 'asc'  THEN q.[Result] END ASC,
        CASE WHEN @SortBy = N'Result' AND @SortDir = 'desc' THEN q.[Result] END DESC,
        CASE WHEN @SortBy = N'QualityMethod' AND @SortDir = 'asc'  THEN q.QualityMethod END ASC,
        CASE WHEN @SortBy = N'QualityMethod' AND @SortDir = 'desc' THEN q.QualityMethod END DESC,
        CASE WHEN @SortBy = N'ProductName' AND @SortDir = 'asc'  THEN k.[KeyRequirement] END ASC,
        CASE WHEN @SortBy = N'ProductName' AND @SortDir = 'desc' THEN k.[KeyRequirement] END DESC,
        q.QualityRecordId ASC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
