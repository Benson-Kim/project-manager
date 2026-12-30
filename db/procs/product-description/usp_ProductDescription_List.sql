-- usp_ProductDescription_List — one page of a project's product register (ADR-0094).
--   Search columns: the product's name, the quality method, the acceptance criteria, and the owner
--   and approver (the linked person's name first, else the typed name).
--   Sort whitelist: ProductName, ProductType, Status, TargetDate, StageName, Owner.
--   Filters: status, product type, delivery stage, and work package (the product's top-level item
--   in the work breakdown).
-- Row-level access: @ProjectId must be accessible at Viewer with governance:read
--   (dbo.usp_Project_AssertAccess -> FORBIDDEN_ROW 50003). A description whose product is removed
--   from the plan, or Internal to someone who may not see it, is left out. LIKE wildcards in
--   @Search are escaped.
-- ActorAccess (ADR-0023) and ActorGrants / ActorRevokes (ADR-0024) of 'governance'.
-- Entity app.ProductDescription (migration 147). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProductDescription_List
    @ActorUserId   INT,
    @ProjectId     INT,
    @Search        NVARCHAR(100) = NULL,
    @SortBy        NVARCHAR(50)  = NULL,
    @SortDir       VARCHAR(4)    = 'asc',
    @Page          INT           = 1,
    @PageSize      INT           = 25,
    @Status        NVARCHAR(30)  = NULL,
    @ProductType   NVARCHAR(20)  = NULL,
    @StageId       INT           = NULL,
    @WorkPackageId INT           = NULL
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'governance:read', @AllowProjectless = 0;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    SET @Page     = CASE WHEN @Page IS NULL OR @Page < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN @PageSize IS NULL OR @PageSize < 1 THEN 1
                         WHEN @PageSize > 100 THEN 100 ELSE @PageSize END;
    SET @SortDir  = CASE WHEN LOWER(@SortDir) = 'desc' THEN 'desc' ELSE 'asc' END;

    IF @Search IS NOT NULL
        SET @Search = REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[');

    WITH Package AS (
        SELECT k.KeyDeliverableId, k.KeyDeliverableId AS WorkPackageId
        FROM app.KeyDeliverable AS k
        WHERE k.ProjectId = @ProjectId AND k.ParentKeyDeliverableId IS NULL AND k.IsDeleted = 0
        UNION ALL
        SELECT c.KeyDeliverableId, p.WorkPackageId
        FROM app.KeyDeliverable AS c
        JOIN Package AS p ON c.ParentKeyDeliverableId = p.KeyDeliverableId
        WHERE c.ProjectId = @ProjectId AND c.IsDeleted = 0
    )
    SELECT d.ProductDescriptionId,
           d.ProjectId,
           d.KeyDeliverableId,
           k.KeyRequirement AS ProductName,
           dt.Deadline AS PlannedDate,
           pk.WorkPackageId,
           d.ProductType,
           d.StageId,
           s.[Name] AS StageName,
           d.OwnerPersonId,
           ownerp.OwnerLinkedName AS OwnerPersonName,
           d.OwnerName,
           d.ApproverPersonId,
           approverp.ApproverLinkedName AS ApproverPersonName,
           d.ApproverName,
           d.QualityMethod,
           d.TargetDate,
           d.[Status],
           d.AcceptanceCriteria,
           d.CreatedAtUtc,
           d.UpdatedAtUtc,
           CAST(d.RowVer AS BIGINT) AS RowVer,
           acc.AccessLevel AS ActorAccess,
           ov.Grants AS ActorGrants,
           ov.Revokes AS ActorRevokes,
           TotalCount = COUNT(*) OVER ()
    FROM app.ProductDescription AS d
    JOIN app.KeyDeliverable AS k
        ON k.KeyDeliverableId = d.KeyDeliverableId AND k.ProjectId = d.ProjectId AND k.IsDeleted = 0
    LEFT JOIN Package AS pk ON pk.KeyDeliverableId = d.KeyDeliverableId
    LEFT JOIN app.ProjectStage AS s ON s.StageId = d.StageId AND s.IsDeleted = 0
    OUTER APPLY (SELECT lp.DisplayName AS OwnerLinkedName FROM app.Person AS lp WHERE lp.PersonId = d.OwnerPersonId) AS ownerp
    OUTER APPLY (SELECT lp.DisplayName AS ApproverLinkedName FROM app.Person AS lp WHERE lp.PersonId = d.ApproverPersonId) AS approverp
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, k.ProjectId, k.VisibilityScope) AS vis
    CROSS APPLY dbo.ufn_KeyDeliverable_DatesFor(@ActorRole, @ActorUserId, k.ProjectId, k.KeyDeliverableId,
                                                k.StartDate, k.Deadline, 0) AS dt
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, d.ProjectId, 0) AS acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, d.ProjectId, N'governance') AS cr
    OUTER APPLY dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, d.ProjectId, N'governance') AS ov
    WHERE d.ProjectId = @ProjectId
      AND d.IsDeleted = 0
      AND vis.CanSee = 1
      AND cr.CanRead = 1
      AND (@Status IS NULL OR d.[Status] = @Status)
      AND (@ProductType IS NULL OR d.ProductType = @ProductType)
      AND (@StageId IS NULL OR d.StageId = @StageId)
      AND (@WorkPackageId IS NULL OR pk.WorkPackageId = @WorkPackageId)
      AND (@Search IS NULL
           OR k.KeyRequirement LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR d.QualityMethod LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR d.AcceptanceCriteria LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR COALESCE(ownerp.OwnerLinkedName, d.OwnerName) LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR COALESCE(approverp.ApproverLinkedName, d.ApproverName) LIKE N'%' + @Search + N'%' ESCAPE N'\')
    ORDER BY
        CASE WHEN @SortBy = N'ProductName' AND @SortDir = 'asc'  THEN k.KeyRequirement END ASC,
        CASE WHEN @SortBy = N'ProductName' AND @SortDir = 'desc' THEN k.KeyRequirement END DESC,
        CASE WHEN @SortBy = N'ProductType' AND @SortDir = 'asc'  THEN d.ProductType END ASC,
        CASE WHEN @SortBy = N'ProductType' AND @SortDir = 'desc' THEN d.ProductType END DESC,
        CASE WHEN @SortBy = N'Status' AND @SortDir = 'asc'  THEN d.[Status] END ASC,
        CASE WHEN @SortBy = N'Status' AND @SortDir = 'desc' THEN d.[Status] END DESC,
        CASE WHEN @SortBy = N'TargetDate' AND @SortDir = 'asc'  THEN d.TargetDate END ASC,
        CASE WHEN @SortBy = N'TargetDate' AND @SortDir = 'desc' THEN d.TargetDate END DESC,
        CASE WHEN @SortBy = N'StageName' AND @SortDir = 'asc'  THEN s.[Name] END ASC,
        CASE WHEN @SortBy = N'StageName' AND @SortDir = 'desc' THEN s.[Name] END DESC,
        CASE WHEN @SortBy = N'Owner' AND @SortDir = 'asc'  THEN COALESCE(ownerp.OwnerLinkedName, d.OwnerName) END ASC,
        CASE WHEN @SortBy = N'Owner' AND @SortDir = 'desc' THEN COALESCE(ownerp.OwnerLinkedName, d.OwnerName) END DESC,
        d.ProductDescriptionId ASC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY
    OPTION (MAXRECURSION 200);
END;
GO
