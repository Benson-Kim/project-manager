-- usp_Supplier_List — paged/filtered list per ADR-0016. Search columns: SupplierName, ContactPerson, EmailAddress, City.
-- Sort whitelist: SupplierName, ContractStartDate, ContractEndDate, Rating.
-- @Rating filter: when supplied, restricts rows to the matching rating value.
-- Row-level access: a supplied @ProjectId must be accessible (dbo.usp_Project_AssertAccess ->
--   FORBIDDEN_ROW 50003); cross-project reads (@ProjectId NULL) return only rows of projects the
--   actor is assigned to (Admin sees all). LIKE wildcards in @Search are escaped.
-- ContractEndDate ASC sort: NULLs placed last so known expiring contracts surface first.
-- ActorAccess (ADR-0023): the actor's access level on each row's project (dbo.ufn_AccessLevel_Resolve);
--   the datasheet uses it to decide per row whether cells are editable. The cross-project filter
--   reads the same rule: a row is listed when the actor has a level on it.
-- Entity app.Supplier (source: tbl3rdPartySupplier). Module: suppliers (#7).
-- ActorGrants / ActorRevokes (ADR-0024): the actor's per-person overrides of 'suppliers' in the
--   row's project (dbo.ufn_Permission_Overrides), so the datasheet gates cells as the procs do.
-- CustomCellsJson: on one project's list, each row's values in the columns that project added
--   (ufn_Supplier_CustomCells); NULL on the cross-project list, which shows no added columns.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Supplier_List
    @ActorUserId INT,
    @ProjectId   INT           = NULL,
    @Rating      NVARCHAR(255) = NULL,
    @Search      NVARCHAR(100) = NULL,
    @SortBy      NVARCHAR(50)  = NULL,
    @SortDir     VARCHAR(4)    = 'asc',
    @Page        INT           = 1,
    @PageSize    INT           = 25
AS
BEGIN
    SET NOCOUNT ON;

    -- The actor's role is read from auth.User, never trusted from the caller.
    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    SET @Page     = CASE WHEN @Page IS NULL OR @Page < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN @PageSize IS NULL OR @PageSize < 1 THEN 1
                         WHEN @PageSize > 100 THEN 100 ELSE @PageSize END;
    SET @SortDir  = CASE WHEN LOWER(@SortDir) = 'desc' THEN 'desc' ELSE 'asc' END;

    IF @ProjectId IS NOT NULL
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer', @Permission = N'suppliers:read';

    DECLARE @Escaped NVARCHAR(200) = CASE
        WHEN @Search IS NOT NULL THEN REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[')
    END;

    SELECT SupplierId,
           [ProjectId],
           [SupplierName],
           [ContactPerson],
           ContactPersonId,
           [EmailAddress],
           [ContractStartDate],
           [ContractEndDate],
           [Rating],
           [Address],
           [ProvinceOrState],
           [Country],
           [PostalCode],
           [City],
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer,
           CASE WHEN @ProjectId IS NOT NULL THEN dbo.ufn_Supplier_CustomCells(s.SupplierId) END AS CustomCellsJson,
           acc.AccessLevel AS ActorAccess,
           ov.Grants AS ActorGrants,
           ov.Revokes AS ActorRevokes,
           TotalCount = COUNT(*) OVER ()
    FROM app.Supplier s
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, s.ProjectId, 0) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, s.ProjectId, N'suppliers') cr
    OUTER APPLY dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, s.ProjectId, N'suppliers') ov
    WHERE s.IsDeleted = 0
      AND (@ProjectId IS NULL OR s.ProjectId = @ProjectId)
      AND (@Rating IS NULL OR s.[Rating] = @Rating)
      AND (@Search IS NULL
           OR s.[SupplierName] LIKE N'%' + @Escaped + N'%' ESCAPE N'\'
           OR s.[ContactPerson] LIKE N'%' + @Escaped + N'%' ESCAPE N'\'
           OR s.[EmailAddress] LIKE N'%' + @Escaped + N'%' ESCAPE N'\'
           OR s.[City] LIKE N'%' + @Escaped + N'%' ESCAPE N'\')
      AND (@ProjectId IS NOT NULL OR acc.AccessLevel IS NOT NULL)
      AND cr.CanRead = 1
    ORDER BY
        CASE WHEN @SortBy = N'SupplierName' AND @SortDir = 'asc'  THEN [SupplierName] END ASC,
        CASE WHEN @SortBy = N'SupplierName' AND @SortDir = 'desc' THEN [SupplierName] END DESC,
        CASE WHEN @SortBy = N'ContractStartDate' AND @SortDir = 'asc'  THEN [ContractStartDate] END ASC,
        CASE WHEN @SortBy = N'ContractStartDate' AND @SortDir = 'desc' THEN [ContractStartDate] END DESC,
        -- ContractEndDate ASC: NULLs last so upcoming expirations appear first (PR-004/PR-005 fix).
        CASE WHEN (@SortBy IS NULL OR @SortBy = N'ContractEndDate') AND @SortDir = 'asc'
             THEN CASE WHEN [ContractEndDate] IS NULL THEN 1 ELSE 0 END END ASC,
        CASE WHEN (@SortBy IS NULL OR @SortBy = N'ContractEndDate') AND @SortDir = 'asc'
             THEN [ContractEndDate] END ASC,
        CASE WHEN @SortBy = N'ContractEndDate' AND @SortDir = 'desc' THEN [ContractEndDate] END DESC,
        CASE WHEN @SortBy = N'Rating' AND @SortDir = 'asc'  THEN [Rating] END ASC,
        CASE WHEN @SortBy = N'Rating' AND @SortDir = 'desc' THEN [Rating] END DESC,
        SupplierId ASC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
