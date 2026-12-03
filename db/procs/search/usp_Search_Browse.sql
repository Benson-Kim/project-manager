-- usp_Search_Browse — page through every record of one kind the actor may open, without a search term.
-- The access predicates are the same as usp_Search_Global and are pinned to it by a guardrail test:
-- role resolved in-proc, soft-deleted rows and projects excluded, ufn_AccessLevel_Resolve must return a level.
-- @Kind is allowlisted (no dynamic SQL). Order is title, project name, id so paging is stable.
-- Total is the full count of accessible rows of that kind, repeated on every row of the page.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Search_Browse
    @ActorUserId INT,
    @Kind        NVARCHAR(20),
    @Page        INT = 1,
    @PageSize    INT = 25
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SET @Kind = LOWER(LTRIM(RTRIM(@Kind)));
    IF @Kind IS NULL OR @Kind NOT IN (N'keyword', N'stakeholder', N'supplier')
        THROW 50004, N'VALIDATION:Invalid browse kind', 1;

    SET @Page = CASE
        WHEN @Page IS NULL OR @Page < 1 THEN 1
        WHEN @Page > 100000 THEN 100000
        ELSE @Page
    END;
    SET @PageSize = CASE
        WHEN @PageSize IS NULL OR @PageSize < 1 THEN 25
        WHEN @PageSize > 50 THEN 50
        ELSE @PageSize
    END;

    DECLARE @Offset INT = (@Page - 1) * @PageSize;
    DECLARE @DotSep NVARCHAR(3) = N' ' + NCHAR(183) + N' ';

    IF @Kind = N'keyword'
    BEGIN
        SELECT N'keyword'                                 AS Kind,
               k.KeywordId                                AS Id,
               p.ProjectId                                AS ProjectId,
               p.ProjectName                              AS ProjectName,
               k.[Keyword]                                AS Title,
               NULLIF(LTRIM(RTRIM(k.[Definition])), N'')  AS Snippet,
               COUNT(*) OVER ()                           AS Total
        FROM app.Keyword AS k
        LEFT JOIN app.Project AS p ON p.ProjectId = k.ProjectId
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, k.ProjectId, 1) AS acc
        WHERE k.IsDeleted = 0
          AND (k.ProjectId IS NULL OR p.IsDeleted = 0)
          AND acc.AccessLevel IS NOT NULL
        ORDER BY
            k.[Keyword] ASC,
            CASE WHEN p.ProjectId IS NULL THEN 1 ELSE 0 END,
            p.ProjectName ASC,
            k.KeywordId ASC
        OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY;
    END
    ELSE IF @Kind = N'stakeholder'
    BEGIN
        SELECT N'stakeholder'                             AS Kind,
               s.StakeholderId                            AS Id,
               p.ProjectId                                AS ProjectId,
               p.ProjectName                              AS ProjectName,
               CONCAT(s.[FirstName], CASE WHEN s.[LastName] IS NOT NULL AND s.[LastName] <> N'' THEN N' ' + s.[LastName] ELSE N'' END) AS Title,
               NULLIF(CONCAT_WS(@DotSep, NULLIF(LTRIM(RTRIM(s.[ProjectRole])), N''), NULLIF(LTRIM(RTRIM(s.[DepartmentOrganization])), N''), NULLIF(LTRIM(RTRIM(s.[EmailAddress])), N'')), N'') AS Snippet,
               COUNT(*) OVER ()                           AS Total
        FROM app.Stakeholder AS s
        INNER JOIN app.Project AS p ON p.ProjectId = s.ProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) AS acc
        WHERE s.IsDeleted = 0
          AND acc.AccessLevel IS NOT NULL
        ORDER BY
            CONCAT(s.[FirstName], CASE WHEN s.[LastName] IS NOT NULL AND s.[LastName] <> N'' THEN N' ' + s.[LastName] ELSE N'' END) ASC,
            p.ProjectName ASC,
            s.StakeholderId ASC
        OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY;
    END
    ELSE
    BEGIN
        SELECT N'supplier'                                AS Kind,
               sp.SupplierId                              AS Id,
               p.ProjectId                                AS ProjectId,
               p.ProjectName                              AS ProjectName,
               sp.[SupplierName]                          AS Title,
               NULLIF(CONCAT_WS(@DotSep, NULLIF(LTRIM(RTRIM(sp.[ContactPerson])), N''), NULLIF(LTRIM(RTRIM(sp.[City])), N''), NULLIF(LTRIM(RTRIM(sp.[Rating])), N'')), N'') AS Snippet,
               COUNT(*) OVER ()                           AS Total
        FROM app.Supplier AS sp
        INNER JOIN app.Project AS p ON p.ProjectId = sp.ProjectId AND p.IsDeleted = 0
        CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) AS acc
        WHERE sp.IsDeleted = 0
          AND acc.AccessLevel IS NOT NULL
        ORDER BY
            sp.[SupplierName] ASC,
            p.ProjectName ASC,
            sp.SupplierId ASC
        OFFSET @Offset ROWS FETCH NEXT @PageSize ROWS ONLY;
    END;
END;
GO
