-- usp_Tolerance_List — paged/filtered list of a project's tolerances per ADR-0016.
--   Search columns: the qualitative tolerances, the notes and the name of the level the row sits
--   at (a stage's name or a work package's title).
--   Sort whitelist: StageNumber, ScopeName, ManualStatus, UpdatedAtUtc.
-- Row-level access: a supplied @ProjectId must be accessible (dbo.usp_Project_AssertAccess ->
--   FORBIDDEN_ROW 50003); a cross-project read (@ProjectId NULL) returns only rows of projects the
--   actor is assigned to (Admin sees all) and whose governance no per-person
--   override hides (dbo.ufn_Permission_CanRead). LIKE wildcards in @Search are escaped.
-- The row carries what the pure evaluator needs: the tolerance figures, and the planned end,
--   forecast end and baseline budget of whatever the tolerance is held against. The project's own
--   tolerance (both ids NULL) reads the project's dates. The RAG itself is computed in TypeScript
--   (src/modules/governance/domain/tolerance-calc.ts), so one rule serves the view and the reports.
-- Entity app.Tolerance (migration 117). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Tolerance_List
    @ActorUserId      INT,
    @ProjectId        INT           = NULL,
    @Search           NVARCHAR(100) = NULL,
    @SortBy           NVARCHAR(50)  = NULL,
    @SortDir          VARCHAR(4)    = 'asc',
    @Page             INT           = 1,
    @PageSize         INT           = 25,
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

    SELECT t.ToleranceId,
           t.[ProjectId],
           t.StageId,
           t.KeyDeliverableId,
           t.TimePlusDays,
           t.TimeMinusDays,
           t.CostPlusPct,
           t.CostMinusPct,
           t.CostPlusAmount,
           t.CostMinusAmount,
           t.ScopeTolerance,
           t.QualityTolerance,
           t.RiskTolerance,
           t.BenefitTolerance,
           t.ManualStatus,
           t.StatusNotes,
           s.StageNumber,
           ISNULL(s.[Name], k.[KeyRequirement]) AS ScopeName,
           CASE WHEN t.StageId IS NOT NULL THEN N'Stage'
                WHEN t.KeyDeliverableId IS NOT NULL THEN N'WorkPackage'
                ELSE N'Project' END AS ScopeKind,
           COALESCE(s.PlannedEnd, k.Deadline, p.EndDate) AS PlannedEnd,
           COALESCE(s.ActualEnd, k.ActualDate) AS ActualEnd,
           COALESCE(s.BaselineBudget, k.Budget) AS BaselineBudget,
           t.CreatedAtUtc,
           t.UpdatedAtUtc,
           CAST(t.RowVer AS BIGINT) AS RowVer,
           acc.AccessLevel AS ActorAccess,
           ov.Grants AS ActorGrants,
           ov.Revokes AS ActorRevokes,
           TotalCount = COUNT(*) OVER ()
    FROM app.Tolerance t
    JOIN app.Project p ON p.ProjectId = t.ProjectId AND p.IsDeleted = 0
    LEFT JOIN app.ProjectStage s ON s.StageId = t.StageId AND s.IsDeleted = 0
    LEFT JOIN app.KeyDeliverable k ON k.KeyDeliverableId = t.KeyDeliverableId AND k.IsDeleted = 0
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, t.ProjectId, 0) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, t.ProjectId, N'governance') cr
    OUTER APPLY dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, t.ProjectId, N'governance') ov
    WHERE t.IsDeleted = 0
      AND (@ProjectId IS NULL OR t.ProjectId = @ProjectId)
      AND (@StageId IS NULL OR t.StageId = @StageId)
      AND (@KeyDeliverableId IS NULL OR t.KeyDeliverableId = @KeyDeliverableId)
      AND (@Search IS NULL
           OR ISNULL(s.[Name], k.[KeyRequirement]) LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR t.ScopeTolerance LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR t.QualityTolerance LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR t.RiskTolerance LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR t.BenefitTolerance LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR t.StatusNotes LIKE N'%' + @Search + N'%' ESCAPE N'\')
      AND (@ProjectId IS NOT NULL OR acc.AccessLevel IS NOT NULL)
      AND cr.CanRead = 1
    ORDER BY
        CASE WHEN @SortBy = N'StageNumber' AND @SortDir = 'asc'  THEN s.StageNumber END ASC,
        CASE WHEN @SortBy = N'StageNumber' AND @SortDir = 'desc' THEN s.StageNumber END DESC,
        CASE WHEN @SortBy = N'ScopeName' AND @SortDir = 'asc'  THEN ISNULL(s.[Name], k.[KeyRequirement]) END ASC,
        CASE WHEN @SortBy = N'ScopeName' AND @SortDir = 'desc' THEN ISNULL(s.[Name], k.[KeyRequirement]) END DESC,
        CASE WHEN @SortBy = N'ManualStatus' AND @SortDir = 'asc'  THEN t.ManualStatus END ASC,
        CASE WHEN @SortBy = N'ManualStatus' AND @SortDir = 'desc' THEN t.ManualStatus END DESC,
        CASE WHEN @SortBy = N'UpdatedAtUtc' AND @SortDir = 'asc'  THEN t.UpdatedAtUtc END ASC,
        CASE WHEN @SortBy = N'UpdatedAtUtc' AND @SortDir = 'desc' THEN t.UpdatedAtUtc END DESC,
        s.StageNumber ASC,
        t.ToleranceId ASC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
