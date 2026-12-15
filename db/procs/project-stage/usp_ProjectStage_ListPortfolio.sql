-- usp_ProjectStage_ListPortfolio — one row a project for the global /reports hub's first tab:
--   where each PRINCE2 project the actor can reach has got to, and what its board set.
-- No @ProjectId: dbo.ufn_AccessLevel_Resolve with acc.AccessLevel IS NOT NULL, and
--   dbo.ufn_Permission_CanRead for a per-person governance override, are the whole filter, so a
--   project the actor cannot reach or read contributes nothing, and p.IsDeleted = 0
--   keeps deleted projects out. Only projects in PRINCE2 mode appear: a Standard project has no
--   stages to report.
-- The current stage is the one in progress or in exception, and failing that the next authorised
--   or planned one, so a project between stages still names where it is going.
-- The RAG reading itself is computed in TypeScript (domain/tolerance-calc.ts): this proc returns
--   the figures that evaluator takes, plus the board's own manual reading.
-- Entity app.ProjectStage (migration 117). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectStage_ListPortfolio
    @ActorUserId INT,
    @Page        INT = 1,
    @PageSize    INT = 50
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    SET @Page     = CASE WHEN @Page IS NULL OR @Page < 1 THEN 1 ELSE @Page END;
    SET @PageSize = CASE WHEN @PageSize IS NULL OR @PageSize < 1 THEN 1
                         WHEN @PageSize > 100 THEN 100 ELSE @PageSize END;

    SELECT p.ProjectId,
           p.[ProjectName],
           p.ProjectCode,
           cur.StageId,
           cur.StageNumber,
           cur.StageName,
           cur.StageStatus,
           cur.PlannedStart,
           cur.PlannedEnd,
           cur.ActualStart,
           cur.ActualEnd,
           cur.BaselineBudget,
           tol.TimePlusDays,
           tol.TimeMinusDays,
           tol.CostPlusPct,
           tol.CostMinusPct,
           tol.CostPlusAmount,
           tol.CostMinusAmount,
           tol.ManualStatus,
           ISNULL(ex.ExceptionCount, 0) AS OpenExceptions,
           ISNULL(stages.StageCount, 0) AS StageCount,
           last.LastReportType,
           last.LastReportDate,
           TotalCount = COUNT(*) OVER ()
    FROM app.Project p
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, p.ProjectId, N'governance') cr
    OUTER APPLY (
        SELECT TOP (1)
               s.StageId,
               s.StageNumber,
               s.[Name] AS StageName,
               s.[Status] AS StageStatus,
               s.PlannedStart,
               s.PlannedEnd,
               s.ActualStart,
               s.ActualEnd,
               s.BaselineBudget
        FROM app.ProjectStage s
        WHERE s.ProjectId = p.ProjectId AND s.IsDeleted = 0
        ORDER BY CASE s.[Status]
                     WHEN N'In Exception' THEN 0
                     WHEN N'In Progress'  THEN 1
                     WHEN N'Authorized'   THEN 2
                     WHEN N'Planned'      THEN 3
                     WHEN N'Completed'    THEN 4
                     ELSE 5 END ASC,
                 s.StageNumber ASC) AS cur
    OUTER APPLY (
        SELECT TOP (1) t.TimePlusDays, t.TimeMinusDays, t.CostPlusPct, t.CostMinusPct,
               t.CostPlusAmount, t.CostMinusAmount, t.ManualStatus
        FROM app.Tolerance t
        WHERE t.ProjectId = p.ProjectId AND t.IsDeleted = 0
          AND t.KeyDeliverableId IS NULL
          AND (t.StageId = cur.StageId OR (t.StageId IS NULL AND cur.StageId IS NULL))
        ORDER BY t.ToleranceId DESC) AS tol
    OUTER APPLY (
        SELECT COUNT(*) AS ExceptionCount
        FROM app.ProjectStage s
        WHERE s.ProjectId = p.ProjectId AND s.IsDeleted = 0
          AND s.[Status] = N'In Exception') AS ex
    OUTER APPLY (
        SELECT COUNT(*) AS StageCount
        FROM app.ProjectStage s
        WHERE s.ProjectId = p.ProjectId AND s.IsDeleted = 0) AS stages
    OUTER APPLY (
        SELECT TOP (1) g.ReportType AS LastReportType, g.ReportDate AS LastReportDate
        FROM app.GovernanceReport g
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, g.ProjectId, g.VisibilityScope) vis
        WHERE g.ProjectId = p.ProjectId AND g.IsDeleted = 0
          AND g.ReportType IN ('HGR', 'ESR')
          AND vis.CanSee = 1
        ORDER BY g.ReportDate DESC, g.ReportId DESC) AS last
    WHERE p.IsDeleted = 0
      AND p.[GovernanceMode] = N'PRINCE2'
      AND acc.AccessLevel IS NOT NULL
      AND cr.CanRead = 1
    ORDER BY CASE WHEN ISNULL(ex.ExceptionCount, 0) > 0 THEN 0 ELSE 1 END ASC,
             p.[ProjectName] ASC,
             p.ProjectId ASC
    OFFSET (@Page - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY;
END;
GO
