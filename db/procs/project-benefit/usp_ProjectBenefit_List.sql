-- usp_ProjectBenefit_List — paged/filtered list of a project's benefits per ADR-0016.
--   Search columns: Title, Category, Status and the measures the benefit is tracked by.
--   Sort whitelist: Title, Category, Status, NextReviewDate.
-- Row-level access: a supplied @ProjectId must be accessible (dbo.usp_Project_AssertAccess ->
--   FORBIDDEN_ROW 50003); a cross-project read (@ProjectId NULL) returns only rows of projects the
--   actor is assigned to (Admin sees all) and whose governance no per-person
--   override hides (dbo.ufn_Permission_CanRead). LIKE wildcards in @Search are escaped.
-- ActorAccess (ADR-0023) and ActorGrants / ActorRevokes (ADR-0024) of 'governance'.
-- Entity app.ProjectBenefit (migration 119). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectBenefit_List
    @ActorUserId INT,
    @ProjectId   INT           = NULL,
    @Search      NVARCHAR(100) = NULL,
    @SortBy      NVARCHAR(50)  = NULL,
    @SortDir     VARCHAR(4)    = 'asc',
    @Page        INT           = 1,
    @PageSize    INT           = 25,
    @Category    NVARCHAR(50)  = NULL,
    @Status      NVARCHAR(30)  = NULL,
    @ObjectiveId INT           = NULL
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

    SELECT b.BenefitId,
           b.[ProjectId],
           b.ObjectiveId,
           o.[ObjectiveText],
           b.Title,
           b.Category,
           b.OwnerStakeholderId,
           LTRIM(RTRIM(ISNULL(ow.FirstName, N'') + N' ' + ISNULL(ow.LastName, N''))) AS OwnerName,
           b.BaselineValue,
           b.TargetValue,
           b.AchievedToDate,
           b.ResidualExpected,
           b.NetBenefitNotes,
           b.MeasurementMethod,
           b.NextReviewDate,
           b.[Status],
           b.CreatedAtUtc,
           b.UpdatedAtUtc,
           CAST(b.RowVer AS BIGINT) AS RowVer,
           acc.AccessLevel AS ActorAccess,
           ov.Grants AS ActorGrants,
           ov.Revokes AS ActorRevokes,
           TotalCount = COUNT(*) OVER ()
    FROM app.ProjectBenefit b
    LEFT JOIN app.Objective o ON o.ObjectiveId = b.ObjectiveId AND o.IsDeleted = 0
    LEFT JOIN app.Stakeholder ow ON ow.StakeholderId = b.OwnerStakeholderId AND ow.IsDeleted = 0
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, b.ProjectId, 0) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, b.ProjectId, N'governance') cr
    OUTER APPLY dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, b.ProjectId, N'governance') ov
    WHERE b.IsDeleted = 0
      AND (@ProjectId IS NULL OR b.ProjectId = @ProjectId)
      AND (@Category IS NULL OR b.Category = @Category)
      AND (@Status IS NULL OR b.[Status] = @Status)
      AND (@ObjectiveId IS NULL OR b.ObjectiveId = @ObjectiveId)
      AND (@Search IS NULL OR b.Title LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR b.Category LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR b.[Status] LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR b.TargetValue LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR b.AchievedToDate LIKE N'%' + @Search + N'%' ESCAPE N'\')
      AND (@ProjectId IS NOT NULL OR acc.AccessLevel IS NOT NULL)
      AND cr.CanRead = 1
    ORDER BY
        CASE WHEN @SortBy = N'Title' AND @SortDir = 'asc'  THEN b.Title END ASC,
        CASE WHEN @SortBy = N'Title' AND @SortDir = 'desc' THEN b.Title END DESC,
        CASE WHEN @SortBy = N'Category' AND @SortDir = 'asc'  THEN b.Category END ASC,
        CASE WHEN @SortBy = N'Category' AND @SortDir = 'desc' THEN b.Category END DESC,
        CASE WHEN @SortBy = N'Status' AND @SortDir = 'asc'  THEN b.[Status] END ASC,
        CASE WHEN @SortBy = N'Status' AND @SortDir = 'desc' THEN b.[Status] END DESC,
        CASE WHEN @SortBy = N'NextReviewDate' AND @SortDir = 'asc'  THEN b.NextReviewDate END ASC,
        CASE WHEN @SortBy = N'NextReviewDate' AND @SortDir = 'desc' THEN b.NextReviewDate END DESC,
        b.BenefitId ASC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
