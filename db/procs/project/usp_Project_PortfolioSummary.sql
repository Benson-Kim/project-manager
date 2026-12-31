-- usp_Project_PortfolioSummary — one health row per live project the actor can reach.
-- Cross-project read: no single project is asserted. The actor's role comes from auth.User
--   (usp_User_GetActorRole) and dbo.ufn_AccessLevel_Resolve(...) IS NOT NULL with p.IsDeleted = 0
--   is the whole row filter, so a project the actor cannot reach contributes nothing.
-- Every figure comes from dbo.ufn_Project_HealthMetrics, which reads a module only when the actor
--   may read it there (ufn_Permission_CanRead) and skips Internal items for external members
--   (ufn_Visibility_CanSee); a denied module returns NULL amounts and 0 counts.
-- @Today is the viewer's day (YYYY-MM-DD); NULL falls back to the server's date.
-- Ordered worst health first, not rated last, then by project name. Bounded by the actor's project count.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_PortfolioSummary
    @ActorUserId INT,
    @Today       DATE = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    SET @Today = ISNULL(@Today, CAST(SYSDATETIME() AS DATE));

    SELECT p.ProjectId,
           p.ProjectCode,
           p.ProjectName,
           p.ProjectStatus,
           p.ProjectPhase,
           p.ProjectPriority,
           p.ProjectManager,
           p.StartDate,
           p.EndDate,
           p.GovernanceMode,
           acc.AccessLevel AS ActorAccess,
           h.WeightedProgressPct,
           h.OverdueDeliverablesCount,
           h.OverdueMilestonesCount,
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
           h.LatestReportId,
           h.LatestReportType,
           h.LatestReportRag,
           h.LatestReportDate,
           h.ComputedHealthRag
    FROM app.Project AS p
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, p.ProjectId, 0) AS acc
    CROSS APPLY dbo.ufn_Project_HealthMetrics(@ActorRole, @ActorUserId, p.ProjectId, @Today, 0) AS h
    WHERE p.IsDeleted = 0
      AND acc.AccessLevel IS NOT NULL
    ORDER BY CASE h.ComputedHealthRag WHEN 'Red' THEN 0 WHEN 'Amber' THEN 1 WHEN 'Green' THEN 2 ELSE 3 END ASC,
             p.ProjectName ASC,
             p.ProjectId ASC;
END;
GO
