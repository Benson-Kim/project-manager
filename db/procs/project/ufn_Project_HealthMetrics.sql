-- ufn_Project_HealthMetrics — one project's health figures, as far as the actor may read them.
-- Shared by usp_Project_PortfolioSummary and usp_Project_HealthSummary so both read one rule.
-- Membership is the caller's check (Viewer asserted, or ufn_AccessLevel_Resolve IS NOT NULL).
-- Per module, dbo.ufn_Permission_CanRead decides: a denied module returns NULL for every figure
--   it feeds, counts included, so nothing about it leaks into a total, a count or the computed
--   health, and a reader can tell "hidden" from "none". Items and reports marked Internal are left
--   out for external members (ufn_Visibility_CanSee), and for everyone when @SharedOnly = 1: the
--   figures an external member could see, used for what a report hands to every one of its readers.
-- Progress: the figure at the top of the reader's own work breakdown (planProgress in
--   src/modules/key-deliverables/schemas/wbs.ts): the top-level items from
--   dbo.ufn_KeyDeliverable_ProgressFor, Cancelled ones left out, weighed as a parent weighs its
--   sub-items. NULL without items, 0 when all are cancelled. Not rounded to a shown figure here, so
--   both screens round the same number.
-- Schedule: the leaves are live deliverables with no live sub-item, Cancelled ones excluded.
--   Overdue: a deadline before @Today, neither Completed nor at 100 percent.
-- Financials: authorised = the live financials' budgets; committed = their live lines' planned
--   amounts; spent = those lines' live invoices (TransactionKind 'actual', IsForecast 0; purchase
--   orders and amounts still expected are not spending), NULL with burn when
--   'financial-tax-invoices' is denied; burn = spent / authorised. An invoice counts with its tax
--   where its financial's budget includes tax, as in usp_Financial_GetEvmSnapshot; committed is
--   before tax.
--   Amounts in different currencies are never added up: when the live financials do not share one
--   CurrencyCode, every money figure is NULL and MixedCurrency = 1; CurrencyCode is the one they
--   share (NULL when mixed or none).
-- Budget drift: two or more of charter estimate, authorised budget and WBS total differ by more than
--   5% of the largest (financials readable only).
-- Latest report: the newest Final status pack or highlight report. A draft is work in progress, so
--   it neither sets the computed health nor counts as the latest status.
-- RegisterHealthRag: the colour without any report, which a new report starts from. Red for an
--   overdue milestone or spend over budget; Amber for an overdue item, burn above 90%, an open high
--   risk or budget drift. Otherwise Green when the reader can see something to measure, else NULL:
--   a live item that is not Cancelled, a live risk or issue, or, with financials readable, a charter
--   estimate or recurring cost, a budget, a recurring fee or a planned amount, or, with
--   'financial-tax-invoices' readable too, any live transaction (invoice, purchase order or
--   forecast), in any currency.
-- ComputedHealthRag: the worse of RegisterHealthRag and the latest report's colour; a final report
--   is also something to measure. NULL is not rated.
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
    items AS (
        SELECT pr.KeyDeliverableId,
               pr.Progress,
               pr.IsCancelled,
               IsTop       = CASE WHEN pr.ParentId IS NULL THEN 1 ELSE 0 END,
               IsLeaf      = CASE WHEN pr.IsCancelled = 0 AND c.KeyDeliverableId IS NULL THEN 1 ELSE 0 END,
               IsDone      = CASE WHEN d.[Status] = N'Completed' OR ROUND(pr.Progress, 6) >= 100 THEN 1 ELSE 0 END,
               W           = ISNULL(pr.Weight, ISNULL(AVG(pr.Weight) OVER (PARTITION BY pr.IsCancelled,
                                 CASE WHEN pr.ParentId IS NULL THEN 1 ELSE 0 END), 1e0)),
               d.IsMilestone,
               d.Budget,
               DeadlineDay = CAST(d.Deadline AS DATE)
        FROM flags AS f
        -- A project without items never starts the progress function, which costs a call even to
        -- answer nothing.
        CROSS APPLY (SELECT TOP (1) k.ProjectId
                     FROM app.KeyDeliverable AS k
                     WHERE f.CanReadDeliverables = 1 AND k.ProjectId = @ProjectId AND k.IsDeleted = 0) AS planned
        CROSS APPLY dbo.ufn_KeyDeliverable_ProgressFor(planned.ProjectId, @ActorRole, @ActorUserId, @SharedOnly) AS pr
        JOIN app.KeyDeliverable AS d ON d.KeyDeliverableId = pr.KeyDeliverableId
        OUTER APPLY (SELECT TOP (1) ch.KeyDeliverableId
                     FROM app.KeyDeliverable AS ch
                     WHERE ch.ParentKeyDeliverableId = d.KeyDeliverableId AND ch.IsDeleted = 0) AS c
    ),
    -- One pass over the items: the progress function is the costly part of this figure.
    schedule AS (
        SELECT LiveItems = SUM(CASE WHEN i.IsCancelled = 0 THEN 1 ELSE 0 END),
               WeightedProgressPct = CAST(CASE
                   WHEN COUNT(*) = 0 THEN NULL
                   WHEN SUM(CASE WHEN i.IsTop = 1 AND i.IsCancelled = 0 THEN i.W END) > 0
                       THEN SUM(CASE WHEN i.IsTop = 1 AND i.IsCancelled = 0 THEN i.Progress * i.W END)
                            / SUM(CASE WHEN i.IsTop = 1 AND i.IsCancelled = 0 THEN i.W END)
                   ELSE ISNULL(AVG(CASE WHEN i.IsTop = 1 AND i.IsCancelled = 0 THEN i.Progress END), 0e0) END
                   AS DECIMAL(9, 6)),
               OverdueDeliverablesCount = SUM(CASE WHEN i.IsLeaf = 1 AND i.IsMilestone = 0 AND i.IsDone = 0
                                                        AND i.DeadlineDay < @Today THEN 1 ELSE 0 END),
               OverdueMilestonesCount   = SUM(CASE WHEN i.IsLeaf = 1 AND i.IsMilestone = 1 AND i.IsDone = 0
                                                        AND i.DeadlineDay < @Today THEN 1 ELSE 0 END),
               CriticalFinishDate       = MAX(CASE WHEN i.IsLeaf = 1 THEN i.DeadlineDay END),
               WbsTotalBudget           = SUM(CASE WHEN i.IsLeaf = 1 THEN CAST(i.Budget AS DECIMAL(19, 2)) END),
               -- The earliest day, then the lowest id: yyyymmdd and the id padded to ten digits.
               NextMilestoneKey         = MIN(CASE WHEN i.IsLeaf = 1 AND i.IsMilestone = 1 AND i.IsDone = 0
                                                        AND i.DeadlineDay >= @Today
                                                   THEN CONVERT(CHAR(8), i.DeadlineDay, 112)
                                                        + RIGHT('0000000000' + CAST(i.KeyDeliverableId AS VARCHAR(10)), 10)
                                              END)
        FROM items AS i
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
               ActualSpent      = (SELECT SUM(CASE WHEN fn.BudgetIncludesTax = 1
                                               THEN CAST(ROUND(t.Amount * (1 + t.TaxRate), 2) AS DECIMAL(19, 2))
                                               ELSE t.Amount END)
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
    -- Whether there is any money figure at all: looked for row by row, so currencies are never added.
    figures AS (
        SELECT HasMoney = CAST(CASE WHEN f.CanReadFinancials = 1 AND (
                   EXISTS (SELECT 1 FROM app.Project AS p
                           WHERE p.ProjectId = @ProjectId AND (p.FinancingCost > 0 OR p.RecurrentCost > 0))
                   OR EXISTS (SELECT 1 FROM app.Financial AS fn
                              WHERE fn.ProjectId = @ProjectId AND fn.IsDeleted = 0
                                AND (fn.Budget > 0 OR fn.RecurrentFees > 0))
                   OR EXISTS (SELECT 1
                              FROM app.Financial AS fn
                              JOIN app.FinancialLine AS ln
                                ON ln.FinancialId = fn.FinancialId AND ln.IsDeleted = 0
                              JOIN app.FinancialLineAmount AS a ON a.FinancialLineId = ln.FinancialLineId
                              WHERE fn.ProjectId = @ProjectId AND fn.IsDeleted = 0 AND a.Amount <> 0)
                   OR EXISTS (SELECT 1
                              FROM app.Financial AS fn
                              JOIN app.FinancialLine AS ln
                                ON ln.FinancialId = fn.FinancialId AND ln.IsDeleted = 0
                              JOIN app.FinancialTransaction AS t
                                ON t.FinancialLineId = ln.FinancialLineId AND t.IsDeleted = 0
                              WHERE fn.ProjectId = @ProjectId AND fn.IsDeleted = 0
                                AND f.CanReadTransactions = 1))
               THEN 1 ELSE 0 END AS BIT)
        FROM flags AS f
    ),
    risks AS (
        SELECT RisksCount         = COUNT(*),
               OpenHighRisksCount = ISNULL(SUM(CASE
                   WHEN ISNULL(r.[Status], N'') <> N'Closed'
                        AND (r.[Priority] IN (N'Critical', N'High') OR r.[Impact] = N'High')
                   THEN 1 ELSE 0 END), 0)
        FROM flags AS f
        JOIN app.RiskIssue AS r
          ON r.ProjectId = @ProjectId AND r.IsDeleted = 0
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, r.VisibilityScope) AS v
        WHERE f.CanReadRisks = 1
          AND v.CanSee = 1
          AND (@SharedOnly = 0 OR r.VisibilityScope <> 'Internal')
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
               DraftReportsCount        = CASE WHEN f.CanReadGovernance = 1 THEN dc.DraftReportsCount END,
               HasRegisterMeasure       = CASE WHEN s.LiveItems > 0 OR rk.RisksCount > 0 OR fg.HasMoney = 1
                                               THEN 1 ELSE 0 END
        FROM flags AS f
        CROSS JOIN schedule AS s
        CROSS JOIN risks AS rk
        CROSS JOIN actions AS ac
        CROSS JOIN drafts AS dc
        CROSS JOIN currency AS cu
        CROSS JOIN figures AS fg
        LEFT JOIN app.Project AS p ON p.ProjectId = @ProjectId
        OUTER APPLY (
            SELECT d.KeyDeliverableId AS NextMilestoneId,
                   CAST(LEFT(LTRIM(RTRIM(d.KeyRequirement)), 255) AS NVARCHAR(255)) AS NextMilestoneName,
                   CAST(d.Deadline AS DATE) AS NextMilestoneDate
            FROM app.KeyDeliverable AS d
            WHERE d.KeyDeliverableId = CAST(RIGHT(s.NextMilestoneKey, 10) AS INT)
        ) AS nm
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
               WHEN reg.Rag = 'Red' OR m.LatestReportRag = 'Red' THEN 'Red'
               WHEN reg.Rag = 'Amber' OR m.LatestReportRag = 'Amber' THEN 'Amber'
               WHEN reg.Rag = 'Green' OR m.LatestReportId IS NOT NULL THEN 'Green' END AS VARCHAR(10)),
           RegisterHealthRag = reg.Rag
    FROM metrics AS m
    CROSS APPLY (
        SELECT Rag = CAST(CASE
            WHEN m.OverdueMilestonesCount > 0 OR m.BurnPct > 100 THEN 'Red'
            WHEN m.OverdueDeliverablesCount > 0 OR m.BurnPct > 90 OR m.OpenHighRisksCount > 0
                 OR m.HasBudgetDrift = 1 THEN 'Amber'
            WHEN m.HasRegisterMeasure = 1 THEN 'Green' END AS VARCHAR(10))
    ) AS reg;
GO
