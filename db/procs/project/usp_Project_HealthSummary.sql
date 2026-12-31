-- usp_Project_HealthSummary — the health banner of one project.
-- Row-level access: the actor needs Viewer on the project (dbo.usp_Project_AssertAccess;
--   NOT_FOUND 50001 for a missing or deleted project, FORBIDDEN_ROW 50003). The banner reads several
--   sections, so no single @Permission decides: dbo.ufn_Project_HealthMetrics reads each section only
--   when ufn_Permission_CanRead allows it, returns its CanRead* flag, and skips Internal items for
--   external members (ufn_Visibility_CanSee).
-- BaselineDeltaDays is NULL until baselines exist. @Today is the viewer's day; NULL falls back to
--   the server's date. @SharedOnly = 1 leaves Internal items and reports out for this actor too:
--   the figures a report may hand to all of its readers, external members included.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_HealthSummary
    @ProjectId   INT,
    @ActorUserId INT,
    @Today       DATE = NULL,
    @SharedOnly  BIT  = 0
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer';

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SET @Today = ISNULL(@Today, CAST(SYSDATETIME() AS DATE));
    SET @SharedOnly = ISNULL(@SharedOnly, 0);

    SELECT p.ProjectId,
           p.ProjectCode,
           p.ProjectName,
           p.ProjectStatus,
           p.ProjectPhase,
           p.StartDate,
           p.EndDate,
           p.GovernanceMode,
           acc.AccessLevel AS ActorAccess,
           h.CanReadDeliverables,
           h.CanReadFinancials,
           h.CanReadRisks,
           h.CanReadMeetings,
           h.CanReadGovernance,
           h.WeightedProgressPct,
           CAST(NULL AS INT) AS BaselineDeltaDays,
           h.CriticalFinishDate,
           h.OverdueDeliverablesCount,
           h.OverdueMilestonesCount,
           h.NextMilestoneId,
           h.NextMilestoneName,
           h.NextMilestoneDate,
           h.OpenHighRisksCount,
           h.OpenActionsCount,
           h.AuthorisedBudget,
           h.CommittedAmount,
           h.ActualSpent,
           h.CurrencyCode,
           h.MixedCurrency,
           h.BurnPct,
           h.WbsTotalBudget,
           h.CharterEstimateBudget,
           h.HasBudgetDrift,
           h.LatestReportId,
           h.LatestReportType,
           h.LatestReportRag,
           h.LatestReportDate,
           h.LatestReportNumber,
           h.LatestReportReleaseState,
           h.DraftReportsCount,
           h.ComputedHealthRag,
           h.RegisterHealthRag
    FROM app.Project AS p
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) AS acc
    CROSS APPLY dbo.ufn_Project_HealthMetrics(@ActorRole, @ActorUserId, p.ProjectId, @Today, @SharedOnly) AS h
    WHERE p.ProjectId = @ProjectId AND p.IsDeleted = 0;
END;
GO
