-- usp_Project_HealthCauses — what gives one project its health colour, each cause with the record
--   behind it: what the dashboard lists when a health colour is clicked.
-- Row-level access: the actor needs Viewer on the project (dbo.usp_Project_AssertAccess;
--   NOT_FOUND 50001 for a missing or deleted project, FORBIDDEN_ROW 50003). As with
--   usp_Project_HealthSummary no single @Permission decides: a module the actor may not read
--   (ufn_Permission_CanRead) gives no cause, and Internal records are left out for external
--   members (ufn_Visibility_CanSee), so nothing here says more than the colour did.
-- The rule is the one ComputedHealthRag is worked out by in dbo.ufn_Project_HealthMetrics, which
--   gives the money and report figures here; the overdue items and high risks it counts are listed
--   by the same conditions. Change the two together (db/tests/governance-procs.cjs compares them).
-- Cause: overdue-milestone, over-budget, report-red (Red); overdue-item, high-burn, high-risk,
--   budget-drift, report-amber (Amber). A Green or not rated project returns no rows. At most 500 records of a
--   cause come back; CauseCount is how many there are.
-- RecordId: the deliverable, risk or report; for money, the financial when the project has one.
-- RecordTitle: a risk's is its description as stored, rich text, for the app to show as plain text.
-- @Today is the viewer's day; NULL falls back to the server's date.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_HealthCauses
    @ProjectId   INT,
    @ActorUserId INT,
    @Today       DATE = NULL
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

    DECLARE @CanReadDeliverables BIT, @CanReadRisks BIT, @CanReadFinancials BIT,
            @BurnPct DECIMAL(19, 1), @Drift BIT, @Authorised DECIMAL(19, 2), @Spent DECIMAL(19, 2),
            @Charter DECIMAL(19, 2), @Wbs DECIMAL(19, 2), @Currency NVARCHAR(3),
            @ReportId INT, @ReportRag VARCHAR(10), @ReportDate DATE, @ReportNumber NVARCHAR(255);
    SELECT @CanReadDeliverables = h.CanReadDeliverables,
           @CanReadRisks        = h.CanReadRisks,
           @CanReadFinancials   = h.CanReadFinancials,
           @BurnPct             = h.BurnPct,
           @Drift               = h.HasBudgetDrift,
           @Authorised          = h.AuthorisedBudget,
           @Spent               = h.ActualSpent,
           @Charter             = h.CharterEstimateBudget,
           @Wbs                 = h.WbsTotalBudget,
           @Currency            = h.CurrencyCode,
           @ReportId            = h.LatestReportId,
           @ReportRag           = h.LatestReportRag,
           @ReportDate          = h.LatestReportDate,
           @ReportNumber        = h.LatestReportNumber
    FROM dbo.ufn_Project_HealthMetrics(@ActorRole, @ActorUserId, @ProjectId, @Today, 0) AS h;

    DECLARE @FinancialId INT;
    IF @CanReadFinancials = 1
        SELECT @FinancialId = CASE WHEN COUNT(*) = 1 THEN MIN(FinancialId) END
        FROM app.Financial
        WHERE ProjectId = @ProjectId AND IsDeleted = 0;

    WITH causes AS (
        SELECT Cause       = CASE WHEN d.IsMilestone = 1 THEN 'overdue-milestone' ELSE 'overdue-item' END,
               RecordId    = d.KeyDeliverableId,
               RecordTitle = CAST(LEFT(LTRIM(RTRIM(d.KeyRequirement)), 255) AS NVARCHAR(255)),
               RecordDate  = CAST(d.Deadline AS DATE)
        FROM dbo.ufn_KeyDeliverable_ProgressFor(@ProjectId, @ActorRole, @ActorUserId, 0) AS pr
        JOIN app.KeyDeliverable AS d ON d.KeyDeliverableId = pr.KeyDeliverableId
        WHERE @CanReadDeliverables = 1
          AND ROUND(pr.Progress, 6) < 100
          AND ISNULL(d.[Status], N'') NOT IN (N'Cancelled', N'Completed')
          AND CAST(d.Deadline AS DATE) < @Today
          AND NOT EXISTS (SELECT 1 FROM app.KeyDeliverable AS c
                          WHERE c.ParentKeyDeliverableId = d.KeyDeliverableId AND c.IsDeleted = 0)
        UNION ALL
        SELECT 'high-risk', r.RiskIssueId,
               CAST(LEFT(LTRIM(RTRIM(r.[Description])), 4000) AS NVARCHAR(4000)), CAST(r.DueDate AS DATE)
        FROM app.RiskIssue AS r
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, r.VisibilityScope) AS v
        WHERE @CanReadRisks = 1
          AND r.ProjectId = @ProjectId AND r.IsDeleted = 0
          AND v.CanSee = 1
          AND ISNULL(r.[Status], N'') <> N'Closed'
          AND (r.[Priority] IN (N'Critical', N'High') OR r.[Impact] = N'High')
        UNION ALL
        SELECT CASE WHEN @BurnPct > 100 THEN 'over-budget' ELSE 'high-burn' END, @FinancialId, NULL, NULL
        WHERE @BurnPct > 90
        UNION ALL
        SELECT 'budget-drift', @FinancialId, NULL, NULL
        WHERE @Drift = 1
        UNION ALL
        SELECT CASE @ReportRag WHEN 'Red' THEN 'report-red' ELSE 'report-amber' END,
               @ReportId, @ReportNumber, @ReportDate
        WHERE @ReportRag IN ('Red', 'Amber')
    ),
    ranked AS (
        SELECT c.Cause, c.RecordId, c.RecordTitle, c.RecordDate,
               Rag        = CAST(CASE WHEN c.Cause IN ('overdue-milestone', 'over-budget', 'report-red')
                                      THEN 'Red' ELSE 'Amber' END AS VARCHAR(10)),
               CauseCount = COUNT(*) OVER (PARTITION BY c.Cause),
               Place      = ROW_NUMBER() OVER (PARTITION BY c.Cause
                                               ORDER BY CASE WHEN c.RecordDate IS NULL THEN 1 ELSE 0 END,
                                                        c.RecordDate, c.RecordId)
        FROM causes AS c
    )
    SELECT r.Cause,
           r.Rag,
           r.CauseCount,
           r.RecordId,
           r.RecordTitle,
           r.RecordDate,
           BurnPct               = CASE WHEN r.Cause IN ('over-budget', 'high-burn') THEN @BurnPct END,
           ActualSpent           = CASE WHEN r.Cause IN ('over-budget', 'high-burn') THEN @Spent END,
           AuthorisedBudget      = CASE WHEN r.Cause IN ('over-budget', 'high-burn', 'budget-drift') THEN @Authorised END,
           CharterEstimateBudget = CASE WHEN r.Cause = 'budget-drift' THEN @Charter END,
           WbsTotalBudget        = CASE WHEN r.Cause = 'budget-drift' THEN @Wbs END,
           CurrencyCode          = CASE WHEN r.Cause IN ('over-budget', 'high-burn', 'budget-drift') THEN @Currency END
    FROM ranked AS r
    WHERE r.Place <= 500
    ORDER BY CASE r.Rag WHEN 'Red' THEN 0 ELSE 1 END, r.Cause, r.Place;
END;
GO
