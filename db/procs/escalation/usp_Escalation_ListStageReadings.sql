-- usp_Escalation_ListStageReadings — what the escalation run needs to read each stage's tolerance:
-- every live stage that is not finished, on a live PRINCE2 project whose stage_outside_tolerance rule
-- is on (or only @ProjectId), with the tolerance set on the stage itself. The stage's dates and budget, and
-- its forecast spend from dbo.ufn_ProjectStage_ForecastSpend, match what usp_ProjectStage_List
-- returns, so the run reads a stage exactly as the stages page does. A system read: no actor, nothing leaves but the figures the reading needs.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Escalation_ListStageReadings
    @ProjectId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    SELECT s.StageId,
           s.ProjectId,
           s.PlannedEnd,
           s.ActualEnd,
           s.BaselineBudget,
           fs.ForecastSpend,
           t.TimePlusDays,
           t.TimeMinusDays,
           t.CostPlusPct,
           t.CostMinusPct,
           t.CostPlusAmount,
           t.CostMinusAmount,
           t.ManualStatus
    FROM app.EscalationRule AS r
    JOIN app.Project AS p ON p.ProjectId = r.ProjectId AND p.IsDeleted = 0
                          AND p.[GovernanceMode] = N'PRINCE2'
    JOIN app.ProjectStage AS s ON s.ProjectId = r.ProjectId AND s.IsDeleted = 0
    JOIN app.Tolerance AS t ON t.StageId = s.StageId AND t.IsDeleted = 0 AND t.KeyDeliverableId IS NULL
    CROSS APPLY dbo.ufn_ProjectStage_ForecastSpend(s.StageId) AS fs
    WHERE r.IsEnabled = 1
      AND r.RuleKind = N'stage_outside_tolerance'
      AND s.[Status] NOT IN (N'Completed', N'Closed')
      AND (@ProjectId IS NULL OR r.ProjectId = @ProjectId)
    ORDER BY s.ProjectId, s.StageId;
END;
GO
