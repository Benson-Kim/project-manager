-- ufn_Project_HealthMetrics — one project's health figures, as far as the actor may read them.
-- Shared by usp_Project_PortfolioSummary and usp_Project_HealthSummary so both read one rule.
-- Membership is the caller's check (Viewer asserted, or ufn_AccessLevel_Resolve IS NOT NULL).
-- Per module, dbo.ufn_Permission_CanRead decides: a denied module returns NULL for every figure
--   it feeds, counts included, so nothing about it leaks into a total, a count or the computed
--   health, and a reader can tell "hidden" from "none". Items and reports marked Internal are left
--   out for external members (ufn_Visibility_CanSee), and for everyone when @SharedOnly = 1: the
--   figures an external member could see, used for what a report hands to every one of its readers.
-- Schedule: the leaves are live deliverables with no live sub-item, Cancelled ones excluded. A leaf
--   weighs its span in days (one day without both dates); Completed counts 100, In Progress 50,
--   On Hold and Blocked 20, anything else 0. Overdue: a deadline before @Today, not Completed.
-- Financials: authorised = the live financials' budgets; committed = their live lines' planned
--   amounts; spent = those lines' live invoices (TransactionKind 'actual', IsForecast 0; purchase
--   orders and amounts still expected are not spending), NULL with burn when
--   'financial-tax-invoices' is denied; burn = spent / authorised.
--   Amounts in different currencies are never added up: when the live financials do not share one
--   CurrencyCode, every money figure is NULL and MixedCurrency = 1; CurrencyCode is the one they
--   share (NULL when mixed or none).
-- Budget drift: two or more of charter estimate, authorised budget and WBS total differ by more than
--   5% of the largest (financials readable only).
-- Latest report: the newest Final status pack or highlight report. A draft is work in progress, so
--   it neither sets the computed health nor counts as the latest status.
-- ComputedHealthRag: Red for an overdue milestone, spend over budget or a latest report rated Red;
--   Amber for an overdue item, burn above 90%, an open high risk, budget drift or a latest report
--   rated Amber; Green otherwise.
USE ProjectManager;
GO
CREATE OR ALTER FUNCTION dbo.ufn_Project_HealthMetrics
(
    @ActorRole   NVARCHAR(50),
    @ActorUserId INT,
    @ProjectId   INT,
    @Today       DATE,
    @SharedOnly  BIT
)
RETURNS TABLE
AS
RETURN
    WITH flags AS (
        SELECT CanReadDeliverables = ISNULL(kd.CanRead, CAST(0 AS BIT)),
               CanReadFinancials   = ISNULL(fi.CanRead, CAST(0 AS BIT)),
               CanReadRisks        = ISNULL(ri.CanRead, CAST(0 AS BIT)),
               CanReadMeetings     = ISNULL(mt.CanRead, CAST(0 AS BIT)),
               CanReadGovernance   = ISNULL(gv.CanRead, CAST(0 AS BIT)),
               CanReadTransactions = ISNULL(ti.CanRead, CAST(0 AS BIT))
        FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'key-deliverables') AS kd
        CROSS JOIN dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'financials') AS fi
        CROSS JOIN dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'risks-issues') AS ri
        CROSS JOIN dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'meetings') AS mt
        CROSS JOIN dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'governance') AS gv
        CROSS JOIN dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'financial-tax-invoices') AS ti
    ),
    currency AS (
        SELECT Currencies = COUNT(DISTINCT fn.CurrencyCode),
               OneCode    = MIN(fn.CurrencyCode)
        FROM app.Financial AS fn
        WHERE fn.ProjectId = @ProjectId AND fn.IsDeleted = 0
    ),
    leaves AS (
        SELECT d.KeyDeliverableId,
               d.[Status],
               d.IsMilestone,
               d.Budget,
               ItemName    = CAST(LEFT(LTRIM(RTRIM(d.KeyRequirement)), 255) AS NVARCHAR(255)),
               DeadlineDay = CAST(d.Deadline AS DATE),
               SpanDays    = CASE WHEN d.StartDate IS NOT NULL AND d.Deadline IS NOT NULL
                                       AND d.Deadline >= d.StartDate
                                  THEN DATEDIFF(DAY, d.StartDate, d.Deadline) + 1
                                  ELSE 1 END,
               Completion  = CASE d.[Status]
                                 WHEN N'Completed'   THEN 100
                                 WHEN N'In Progress' THEN 50
                                 WHEN N'On Hold'     THEN 20
                                 WHEN N'Blocked'     THEN 20
                                 ELSE 0 END
        FROM flags AS f
        JOIN app.KeyDeliverable AS d
          ON d.ProjectId = @ProjectId AND d.IsDeleted = 0
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, d.VisibilityScope) AS v
        WHERE f.CanReadDeliverables = 1
          AND v.CanSee = 1
          AND (@SharedOnly = 0 OR d.VisibilityScope <> 'Internal')
          AND ISNULL(d.[Status], N'') <> N'Cancelled'
          AND NOT EXISTS (SELECT 1 FROM app.KeyDeliverable AS c
                          WHERE c.ParentKeyDeliverableId = d.KeyDeliverableId AND c.IsDeleted = 0)
    ),
    schedule AS (
        SELECT WeightedProgressPct      = CAST(ROUND(SUM(CAST(l.SpanDays AS DECIMAL(19, 4)) * l.Completion)
                                                     / NULLIF(SUM(CAST(l.SpanDays AS DECIMAL(19, 4))), 0), 1)
                                               AS DECIMAL(5, 1)),
               OverdueDeliverablesCount = SUM(CASE WHEN l.IsMilestone = 0 AND l.DeadlineDay < @Today
                                                        AND ISNULL(l.[Status], N'') <> N'Completed'
                                                   THEN 1 ELSE 0 END),
               OverdueMilestonesCount   = SUM(CASE WHEN l.IsMilestone = 1 AND l.DeadlineDay < @Today
                                                        AND ISNULL(l.[Status], N'') <> N'Completed'
                                                   THEN 1 ELSE 0 END),
               CriticalFinishDate       = MAX(l.DeadlineDay),
               WbsTotalBudget           = SUM(CAST(l.Budget AS DECIMAL(19, 2)))
        FROM leaves AS l
    ),
    nextMilestone AS (
        SELECT TOP (1) l.KeyDeliverableId AS NextMilestoneId,
                       l.ItemName AS NextMilestoneName,
                       l.DeadlineDay AS NextMilestoneDate
        FROM leaves AS l
        WHERE l.IsMilestone = 1
          AND l.DeadlineDay >= @Today
          AND ISNULL(l.[Status], N'') <> N'Completed'
        ORDER BY l.DeadlineDay ASC, l.KeyDeliverableId ASC
    ),
    money AS (
        SELECT AuthorisedBudget = (SELECT SUM(CAST(fn.Budget AS DECIMAL(19, 2)))
                                   FROM app.Financial AS fn
                                   WHERE fn.ProjectId = @ProjectId AND fn.IsDeleted = 0),
               CommittedAmount  = (SELECT SUM(a.Amount)
                                   FROM app.Financial AS fn
                                   JOIN app.FinancialLine AS ln
                                     ON ln.FinancialId = fn.FinancialId AND ln.IsDeleted = 0
                                   JOIN app.FinancialLineAmount AS a ON a.FinancialLineId = ln.FinancialLineId
                                   WHERE fn.ProjectId = @ProjectId AND fn.IsDeleted = 0),
               ActualSpent      = (SELECT SUM(t.Amount)
                                   FROM app.Financial AS fn
                                   JOIN app.FinancialLine AS ln
                                     ON ln.FinancialId = fn.FinancialId AND ln.IsDeleted = 0
                                   JOIN app.FinancialTransaction AS t
                                     ON t.FinancialLineId = ln.FinancialLineId AND t.IsDeleted = 0
                                    AND t.TransactionKind = 'actual' AND t.IsForecast = 0
                                   WHERE fn.ProjectId = @ProjectId AND fn.IsDeleted = 0
                                     AND f.CanReadTransactions = 1)
        FROM flags AS f
        WHERE f.CanReadFinancials = 1
          AND (SELECT COUNT(DISTINCT fn.CurrencyCode)
               FROM app.Financial AS fn
               WHERE fn.ProjectId = @ProjectId AND fn.IsDeleted = 0) <= 1
    ),
    risks AS (
        SELECT OpenHighRisksCount = COUNT(*)
        FROM flags AS f
        JOIN app.RiskIssue AS r
          ON r.ProjectId = @ProjectId AND r.IsDeleted = 0
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, r.VisibilityScope) AS v
        WHERE f.CanReadRisks = 1
          AND v.CanSee = 1
          AND (@SharedOnly = 0 OR r.VisibilityScope <> 'Internal')
          AND ISNULL(r.[Status], N'') <> N'Closed'
          AND (r.[Priority] IN (N'Critical', N'High') OR r.[Impact] = N'High')
    ),
    actions AS (
        SELECT OpenActionsCount = COUNT(*)
        FROM flags AS f
        JOIN app.Meeting AS m
          ON m.ProjectId = @ProjectId AND m.IsDeleted = 0
        JOIN app.MeetingActionItem AS ai
          ON ai.MeetingId = m.MeetingId AND ai.IsDeleted = 0
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, m.VisibilityScope) AS v
        WHERE f.CanReadMeetings = 1
          AND v.CanSee = 1
          AND (@SharedOnly = 0 OR m.VisibilityScope <> 'Internal')
          AND ai.[Status] <> 'completed'
    ),
    latest AS (
        SELECT TOP (1) g.ReportId, g.ReportType, g.OverallRag, g.ReportDate, g.DocumentNumber, g.ReleaseState
        FROM flags AS f
        JOIN app.GovernanceReport AS g
          ON g.ProjectId = @ProjectId AND g.IsDeleted = 0
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, g.VisibilityScope) AS v
        WHERE f.CanReadGovernance = 1
          AND g.ReportType IN ('PSR', 'HGR')
          AND g.ReleaseState = 'Final'
          AND v.CanSee = 1
          AND (@SharedOnly = 0 OR g.VisibilityScope <> 'Internal')
        ORDER BY g.ReportDate DESC, g.ReportId DESC
    ),
    drafts AS (
        SELECT DraftReportsCount = COUNT(*)
        FROM flags AS f
        JOIN app.GovernanceReport AS g
          ON g.ProjectId = @ProjectId AND g.IsDeleted = 0
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, g.VisibilityScope) AS v
        WHERE f.CanReadGovernance = 1
          AND g.ReleaseState = 'Draft'
          AND v.CanSee = 1
          AND (@SharedOnly = 0 OR g.VisibilityScope <> 'Internal')
    ),
    metrics AS (
        SELECT f.CanReadDeliverables,
               f.CanReadFinancials,
               f.CanReadRisks,
               f.CanReadMeetings,
               f.CanReadGovernance,
               s.WeightedProgressPct,
               OverdueDeliverablesCount = CASE WHEN f.CanReadDeliverables = 1
                                               THEN ISNULL(s.OverdueDeliverablesCount, 0) END,
               OverdueMilestonesCount   = CASE WHEN f.CanReadDeliverables = 1
                                               THEN ISNULL(s.OverdueMilestonesCount, 0) END,
               nm.NextMilestoneId,
               nm.NextMilestoneName,
               nm.NextMilestoneDate,
               s.CriticalFinishDate,
               WbsTotalBudget           = CAST(s.WbsTotalBudget AS DECIMAL(19, 2)),
               CharterEstimateBudget    = CAST(p.FinancingCost AS DECIMAL(19, 2)),
               OpenHighRisksCount       = CASE WHEN f.CanReadRisks = 1 THEN rk.OpenHighRisksCount END,
               OpenActionsCount         = CASE WHEN f.CanReadMeetings = 1 THEN ac.OpenActionsCount END,
               AuthorisedBudget         = CAST(mo.AuthorisedBudget AS DECIMAL(19, 2)),
               CommittedAmount          = CAST(mo.CommittedAmount AS DECIMAL(19, 2)),
               ActualSpent              = CAST(mo.ActualSpent AS DECIMAL(19, 2)),
               CurrencyCode             = CASE WHEN f.CanReadFinancials = 1 AND cu.Currencies = 1
                                               THEN CAST(cu.OneCode AS NVARCHAR(3)) END,
               MixedCurrency            = CASE WHEN f.CanReadFinancials = 1
                                               THEN CAST(CASE WHEN cu.Currencies > 1 THEN 1 ELSE 0 END AS BIT) END,
               BurnPct                  = CASE WHEN mo.AuthorisedBudget > 0 AND f.CanReadTransactions = 1
                                               THEN CAST(ROUND(ISNULL(mo.ActualSpent, 0) * 100 / mo.AuthorisedBudget, 1)
                                                         AS DECIMAL(19, 1)) END,
               HasBudgetDrift           = CASE WHEN f.CanReadFinancials = 1 THEN dr.HasBudgetDrift END,
               LatestReportId           = lt.ReportId,
               LatestReportType         = CAST(lt.ReportType AS VARCHAR(4)),
               LatestReportRag          = CAST(lt.OverallRag AS VARCHAR(10)),
               LatestReportDate         = lt.ReportDate,
               LatestReportNumber       = lt.DocumentNumber,
               LatestReportReleaseState = CAST(lt.ReleaseState AS VARCHAR(10)),
               DraftReportsCount        = CASE WHEN f.CanReadGovernance = 1 THEN dc.DraftReportsCount END
        FROM flags AS f
        CROSS JOIN schedule AS s
        CROSS JOIN risks AS rk
        CROSS JOIN actions AS ac
        CROSS JOIN drafts AS dc
        CROSS JOIN currency AS cu
        LEFT JOIN app.Project AS p ON p.ProjectId = @ProjectId
        LEFT JOIN nextMilestone AS nm ON 1 = 1
        LEFT JOIN money AS mo ON 1 = 1
        LEFT JOIN latest AS lt ON 1 = 1
        OUTER APPLY (
            SELECT HasBudgetDrift = CAST(CASE WHEN COUNT(x.Amount) >= 2 AND MAX(x.Amount) > 0
                                                   AND MAX(x.Amount) - MIN(x.Amount) > MAX(x.Amount) * 0.05
                                              THEN 1 ELSE 0 END AS BIT)
            FROM (VALUES (CAST(p.FinancingCost AS DECIMAL(19, 2))),
                         (CAST(mo.AuthorisedBudget AS DECIMAL(19, 2))),
                         (CAST(s.WbsTotalBudget AS DECIMAL(19, 2)))) AS x(Amount)
        ) AS dr
    )
    SELECT m.CanReadDeliverables,
           m.CanReadFinancials,
           m.CanReadRisks,
           m.CanReadMeetings,
           m.CanReadGovernance,
           m.WeightedProgressPct,
           m.OverdueDeliverablesCount,
           m.OverdueMilestonesCount,
           m.NextMilestoneId,
           m.NextMilestoneName,
           m.NextMilestoneDate,
           m.CriticalFinishDate,
           m.WbsTotalBudget,
           m.CharterEstimateBudget,
           m.OpenHighRisksCount,
           m.OpenActionsCount,
           m.AuthorisedBudget,
           m.CommittedAmount,
           m.ActualSpent,
           m.CurrencyCode,
           m.MixedCurrency,
           m.BurnPct,
           m.HasBudgetDrift,
           m.LatestReportId,
           m.LatestReportType,
           m.LatestReportRag,
           m.LatestReportDate,
           m.LatestReportNumber,
           m.LatestReportReleaseState,
           m.DraftReportsCount,
           ComputedHealthRag = CAST(CASE
               WHEN m.OverdueMilestonesCount > 0 OR m.BurnPct > 100 OR m.LatestReportRag = 'Red'
                   THEN 'Red'
               WHEN m.OverdueDeliverablesCount > 0 OR m.BurnPct > 90 OR m.OpenHighRisksCount > 0
                    OR m.HasBudgetDrift = 1 OR m.LatestReportRag = 'Amber'
                   THEN 'Amber'
               ELSE 'Green' END AS VARCHAR(10))
    FROM metrics AS m;
GO
