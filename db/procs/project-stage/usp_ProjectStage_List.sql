-- usp_ProjectStage_List — paged/filtered list of a project's management stages per ADR-0016.
--   Search columns: Name, Status, StageKind and the stage reference as the app shows it (SG-02).
--   Sort whitelist: StageNumber, Name, Status, PlannedStart, PlannedEnd.
-- Row-level access: a supplied @ProjectId must be accessible (dbo.usp_Project_AssertAccess ->
--   FORBIDDEN_ROW 50003); a cross-project read (@ProjectId NULL) returns only rows of projects the
--   actor is assigned to (Admin sees all). LIKE wildcards in @Search are escaped.
-- ActorAccess (ADR-0023) and ActorGrants / ActorRevokes (ADR-0024) of 'governance', so the view
--   gates its buttons exactly as the write procs do.
-- WorkPackageCount is the live key deliverables placed in the stage; the tolerance evaluator reads
--   the stage's own dates and budget, so they are returned whether or not a tolerance exists yet.
-- ForecastSpend is what the stage is forecast to have cost by the time it closes: the amounts
--   already spent on the budget lines placed in it plus the amounts still expected (migration
--   123). The tolerance evaluator holds it against the whole baseline budget, so money already
--   spent has to be in it or a stage that has used up its budget reads as being within tolerance.
--   It is NULL, never 0, when the stage has no budget lines carrying either, so a reader can tell
--   a stage forecast to spend nothing from one nobody has costed.
-- Entity app.ProjectStage (migration 117). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectStage_List
    @ActorUserId INT,
    @ProjectId   INT           = NULL,
    @Search      NVARCHAR(100) = NULL,
    @SortBy      NVARCHAR(50)  = NULL,
    @SortDir     VARCHAR(4)    = 'asc',
    @Page        INT           = 1,
    @PageSize    INT           = 25,
    @Status      NVARCHAR(30)  = NULL,
    @StageKind   NVARCHAR(20)  = NULL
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
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer';

    IF @Search IS NOT NULL
        SET @Search = REPLACE(REPLACE(REPLACE(REPLACE(@Search, N'\', N'\\'), N'%', N'\%'), N'_', N'\_'), N'[', N'\[');

    SELECT s.StageId,
           s.[ProjectId],
           s.StageNumber,
           s.[Name],
           s.StageKind,
           s.[Status],
           s.PlannedStart,
           s.PlannedEnd,
           s.ActualStart,
           s.ActualEnd,
           s.BaselineBudget,
           s.Objectives,
           s.GateDecisionId,
           s.AuthorizedByUserId,
           s.AuthorizedAtUtc,
           (SELECT COUNT(*) FROM app.KeyDeliverable AS k
            WHERE k.StageId = s.StageId AND k.IsDeleted = 0) AS WorkPackageCount,
           -- What the stage's own budget lines say it will have cost at completion: the amounts
           -- already spent together with those still expected. A stage carrying neither stays
           -- NULL, so nothing downstream prints a figure nobody entered.
           (SELECT SUM(t.Amount)
            FROM app.FinancialTransaction AS t
            JOIN app.FinancialLine AS fl ON fl.FinancialLineId = t.FinancialLineId
            WHERE fl.StageId = s.StageId
              AND fl.IsDeleted = 0
              AND t.IsDeleted = 0) AS ForecastSpend,
           s.CreatedAtUtc,
           s.UpdatedAtUtc,
           CAST(s.RowVer AS BIGINT) AS RowVer,
           acc.AccessLevel AS ActorAccess,
           ov.Grants AS ActorGrants,
           ov.Revokes AS ActorRevokes,
           TotalCount = COUNT(*) OVER ()
    FROM app.ProjectStage s
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, s.ProjectId, 0) acc
    OUTER APPLY dbo.ufn_Permission_Overrides(@ActorRole, @ActorUserId, s.ProjectId, N'governance') ov
    WHERE s.IsDeleted = 0
      AND (@ProjectId IS NULL OR s.ProjectId = @ProjectId)
      AND (@Status IS NULL OR s.[Status] = @Status)
      AND (@StageKind IS NULL OR s.StageKind = @StageKind)
      AND (@Search IS NULL OR s.[Name] LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR s.[Status] LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR s.StageKind LIKE N'%' + @Search + N'%' ESCAPE N'\'
           OR N'SG-' + RIGHT(N'0' + CAST(s.StageNumber AS NVARCHAR(10)), 2)
              LIKE N'%' + @Search + N'%' ESCAPE N'\')
      AND (@ProjectId IS NOT NULL OR acc.AccessLevel IS NOT NULL)
    ORDER BY
        CASE WHEN @SortBy = N'StageNumber' AND @SortDir = 'asc'  THEN StageNumber END ASC,
        CASE WHEN @SortBy = N'StageNumber' AND @SortDir = 'desc' THEN StageNumber END DESC,
        CASE WHEN @SortBy = N'Name' AND @SortDir = 'asc'  THEN [Name] END ASC,
        CASE WHEN @SortBy = N'Name' AND @SortDir = 'desc' THEN [Name] END DESC,
        CASE WHEN @SortBy = N'Status' AND @SortDir = 'asc'  THEN [Status] END ASC,
        CASE WHEN @SortBy = N'Status' AND @SortDir = 'desc' THEN [Status] END DESC,
        CASE WHEN @SortBy = N'PlannedStart' AND @SortDir = 'asc'  THEN PlannedStart END ASC,
        CASE WHEN @SortBy = N'PlannedStart' AND @SortDir = 'desc' THEN PlannedStart END DESC,
        CASE WHEN @SortBy = N'PlannedEnd' AND @SortDir = 'asc'  THEN PlannedEnd END ASC,
        CASE WHEN @SortBy = N'PlannedEnd' AND @SortDir = 'desc' THEN PlannedEnd END DESC,
        s.StageNumber ASC,
        StageId ASC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
