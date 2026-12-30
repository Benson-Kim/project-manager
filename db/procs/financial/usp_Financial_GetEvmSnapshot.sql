-- usp_Financial_GetEvmSnapshot - the project's earned value as of @AsOfDate, from live data:
--   BAC  the latest live baseline's authorised budget when it has one (BacSource 'baseline'); else
--        each live financial's authorised Budget, or its plan total where it has none, on that
--        financial's own basis (tax included when BudgetIncludesTax) (BacSource 'financial').
--   EV   BAC x the work done: the live leaf WBS items (Cancelled left out) weighted by budget (the
--        baseline's PlannedBudget where the item has one, else its Budget), or by span in days when
--        no item has a budget; each item counts its progress from dbo.ufn_KeyDeliverable_ProgressFor,
--        the figure the Gantt shows (stated %, else its requirements, else its status).
--   PV   BAC x the work planned by @AsOfDate. With a baseline (PvSource 'baseline'): its leaf items,
--        weighted as for EV, each planned linearly by calendar day from PlannedStart to PlannedEnd.
--        Items without a planned date are left out.
--        Without one (PvSource 'financial'): the financials' plan curve, each fiscal year's pre-tax
--        amount (typed, or escalated for a recurrent line as the calculator does) spread evenly over
--        the year's days.
--   AC   live invoices ('actual', not forecast) dated by @AsOfDate, on each financial's basis, plus
--        billable time not invoiced yet: TimeSpent x HourlyRateSnapshot of billable activities
--        dated by @AsOfDate (activity date, else completed, requested, or created), each rounded
--        to the cent.
--   CPI = EV / AC, SPI = EV / PV, EAC = BAC / CPI, ETC = EAC - AC, VAC = BAC - EAC,
--   TCPI = (BAC - EV) / (BAC - AC). A zero or unknown divisor gives NULL, never an error, and the
--   formulas are those of earnedValue() in src/modules/financials/calc/project-math.ts.
-- Amounts in different currencies are never added: when the live financials use several, every money
-- figure and index is NULL and MixedCurrency = 1. What the actor may not read stays out: EV and PV
-- need 'key-deliverables' (and only items they can see count), AC needs 'financial-tax-invoices', and
-- time counts only with 'daily-activities' (LabourIncluded says whether it did).
-- Sets: 1. the snapshot; 2. each leaf item the actor can read with its planned and logged hours, its
-- completion and budget; 3. logged hours per week for the 8 weeks up to @AsOfDate (Monday first).
-- Access: Viewer with 'financials:read' on the project (NOT_FOUND 50001, FORBIDDEN_ROW 50003).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Financial_GetEvmSnapshot
    @ProjectId   INT,
    @AsOfDate    DATE,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'financials:read';

    IF @AsOfDate IS NULL
        THROW 50004, N'VALIDATION:A date is required', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @CanReadDeliverables BIT =
        ISNULL((SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'key-deliverables')), 0);
    DECLARE @CanReadTaxInvoices BIT =
        ISNULL((SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'financial-tax-invoices')), 0);
    DECLARE @CanReadActivities BIT =
        ISNULL((SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'daily-activities')), 0);

    DECLARE @Currencies INT =
        (SELECT COUNT(DISTINCT CurrencyCode) FROM app.Financial WHERE ProjectId = @ProjectId AND IsDeleted = 0);
    DECLARE @Mixed BIT = CASE WHEN @Currencies > 1 THEN 1 ELSE 0 END;

    DECLARE @BaselineId INT, @BaselineBudget DECIMAL(19, 2);
    SELECT TOP (1) @BaselineId = b.ProjectBaselineId, @BaselineBudget = b.AuthorisedFinancialBudget
    FROM app.ProjectBaseline AS b
    WHERE b.ProjectId = @ProjectId AND b.IsDeleted = 0
    ORDER BY b.CapturedAtUtc DESC, b.ProjectBaselineId DESC;

    -- The plan, year by year, as the calculator builds it (typed years win; a recurrent line escalates
    -- the year before it, rounded to the cent).
    DECLARE @Plan TABLE (
        FinancialId     INT NOT NULL,
        FinancialLineId INT NOT NULL,
        FiscalYear      SMALLINT NOT NULL,
        BeforeTax       DECIMAL(19, 2) NOT NULL,
        OnBasis         DECIMAL(19, 2) NOT NULL,
        YearStart       DATE NOT NULL,
        YearDays        INT NOT NULL,
        PRIMARY KEY (FinancialLineId, FiscalYear));

    DECLARE @Years TABLE (
        FinancialId     INT NOT NULL,
        FinancialLineId INT NOT NULL,
        FiscalYear      SMALLINT NOT NULL,
        Typed           DECIMAL(19, 2) NULL,
        IsRecurrent     BIT NOT NULL,
        EscalationRate  DECIMAL(9, 6) NOT NULL,
        PRIMARY KEY (FinancialLineId, FiscalYear));

    INSERT INTO @Years (FinancialId, FinancialLineId, FiscalYear, Typed, IsRecurrent, EscalationRate)
    SELECT l.FinancialId, l.FinancialLineId, CAST(f.FirstFiscalYear + n.N AS SMALLINT), a.Amount,
           l.IsRecurrent, f.EscalationRate
    FROM app.FinancialLine AS l
    JOIN app.Financial AS f ON f.FinancialId = l.FinancialId
    JOIN (VALUES (0), (1), (2), (3), (4), (5), (6)) AS n (N) ON n.N < f.HorizonYears
    LEFT JOIN app.FinancialLineAmount AS a
      ON a.FinancialLineId = l.FinancialLineId AND a.FiscalYear = f.FirstFiscalYear + n.N
    WHERE f.ProjectId = @ProjectId AND f.IsDeleted = 0 AND l.IsDeleted = 0;

    WITH chain AS (
        SELECT y.FinancialId, y.FinancialLineId, y.FiscalYear, y.Typed AS Amount
        FROM @Years AS y
        JOIN app.Financial AS f ON f.FinancialId = y.FinancialId
        WHERE y.FiscalYear = f.FirstFiscalYear
        UNION ALL
        SELECT y.FinancialId, y.FinancialLineId, y.FiscalYear,
               CAST(COALESCE(y.Typed,
                             CASE WHEN y.IsRecurrent = 1 AND c.Amount IS NOT NULL
                                  THEN ROUND(c.Amount * (1 + y.EscalationRate), 2) END)
                    AS DECIMAL(19, 2))
        FROM chain AS c
        JOIN @Years AS y ON y.FinancialLineId = c.FinancialLineId AND y.FiscalYear = c.FiscalYear + 1
    )
    INSERT INTO @Plan (FinancialId, FinancialLineId, FiscalYear, BeforeTax, OnBasis, YearStart, YearDays)
    SELECT c.FinancialId, c.FinancialLineId, c.FiscalYear, ISNULL(c.Amount, 0),
           CASE WHEN f.BudgetIncludesTax = 1
                THEN CAST(ROUND(ISNULL(c.Amount, 0) * (1 + ISNULL(r.Rate, 0)), 2) AS DECIMAL(19, 2))
                ELSE ISNULL(c.Amount, 0) END,
           ys.YearStart,
           DATEDIFF(DAY, ys.YearStart, DATEADD(YEAR, 1, ys.YearStart))
    FROM chain AS c
    JOIN app.Financial AS f ON f.FinancialId = c.FinancialId
    JOIN app.FinancialLine AS l ON l.FinancialLineId = c.FinancialLineId
    OUTER APPLY dbo.ufn_FinancialTaxProfile_RateFor(l.FinancialTaxProfileId, c.FiscalYear) AS r
    CROSS APPLY (SELECT DATEFROMPARTS(c.FiscalYear, f.FiscalYearStartMonth, 1) AS YearStart) AS ys;

    DECLARE @FinancialBac DECIMAL(19, 2) =
        (SELECT SUM(COALESCE(CAST(f.Budget AS DECIMAL(19, 2)), pt.PlanTotal, 0))
         FROM app.Financial AS f
         OUTER APPLY (SELECT SUM(p.OnBasis) AS PlanTotal FROM @Plan AS p WHERE p.FinancialId = f.FinancialId) AS pt
         WHERE f.ProjectId = @ProjectId AND f.IsDeleted = 0);

    DECLARE @Bac DECIMAL(19, 2) = CASE WHEN @Mixed = 1 THEN NULL
                                      ELSE COALESCE(@BaselineBudget, @FinancialBac) END;
    DECLARE @BacSource VARCHAR(10) = CASE WHEN @BaselineBudget IS NOT NULL THEN 'baseline' ELSE 'financial' END;

    -- Leaf items the actor may read, with the weight and completion EV takes from them.
    DECLARE @Leaves TABLE (
        KeyDeliverableId INT PRIMARY KEY,
        ItemName         NVARCHAR(255) NULL,
        Budget           DECIMAL(19, 2) NULL,
        SpanDays         INT NOT NULL,
        Completion       FLOAT NOT NULL,
        PlannedHours     DECIMAL(9, 2) NULL,
        ActualHours      DECIMAL(19, 2) NULL);

    INSERT INTO @Leaves (KeyDeliverableId, ItemName, Budget, SpanDays, Completion, PlannedHours, ActualHours)
    SELECT k.KeyDeliverableId,
           CAST(LEFT(LTRIM(RTRIM(k.KeyRequirement)), 255) AS NVARCHAR(255)),
           COALESCE(kb.PlannedBudget, k.Budget),
           CASE WHEN k.StartDate IS NOT NULL AND k.Deadline IS NOT NULL AND k.Deadline >= k.StartDate
                THEN DATEDIFF(DAY, k.StartDate, k.Deadline) + 1 ELSE 1 END,
           pr.Progress,
           k.PlannedHours,
           CASE WHEN @CanReadActivities = 1
                THEN (SELECT SUM(da.TimeSpent) FROM app.DailyActivity AS da
                      WHERE da.KeyDeliverableId = k.KeyDeliverableId AND da.ProjectId = @ProjectId
                        AND da.IsDeleted = 0) END
    FROM dbo.ufn_KeyDeliverable_ProgressFor(@ProjectId, @ActorRole, @ActorUserId, 0) AS pr
    JOIN app.KeyDeliverable AS k ON k.KeyDeliverableId = pr.KeyDeliverableId
    CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, k.VisibilityScope) AS v
    LEFT JOIN app.KeyDeliverableBaseline AS kb
      ON kb.ProjectBaselineId = @BaselineId AND kb.KeyDeliverableId = k.KeyDeliverableId
    WHERE @CanReadDeliverables = 1
      AND NOT EXISTS (SELECT 1 FROM app.KeyDeliverable AS ch
                      WHERE ch.ParentKeyDeliverableId = k.KeyDeliverableId AND ch.IsDeleted = 0)
      AND k.ProjectId = @ProjectId AND k.IsDeleted = 0 AND v.CanSee = 1
      AND ISNULL(k.[Status], N'') <> N'Cancelled';

    DECLARE @ByBudget BIT = CASE WHEN EXISTS (SELECT 1 FROM @Leaves WHERE Budget > 0) THEN 1 ELSE 0 END;
    DECLARE @EarnedFraction DECIMAL(38, 12) =
        (SELECT SUM(CAST(CASE WHEN @ByBudget = 1 THEN ISNULL(Budget, 0) ELSE SpanDays END AS DECIMAL(38, 12))
                    * Completion / 100)
                / NULLIF(SUM(CAST(CASE WHEN @ByBudget = 1 THEN ISNULL(Budget, 0) ELSE SpanDays END
                                  AS DECIMAL(38, 12))), 0)
         FROM @Leaves);

    -- The share of the work planned by @AsOfDate.
    DECLARE @PlannedFraction DECIMAL(38, 12);
    IF @BaselineId IS NOT NULL
    BEGIN
        DECLARE @Planned TABLE (Budget DECIMAL(19, 2) NULL, SpanDays INT NOT NULL, Share DECIMAL(38, 12) NOT NULL);
        INSERT INTO @Planned (Budget, SpanDays, Share)
        SELECT kb.PlannedBudget,
               CASE WHEN s.StartDay IS NOT NULL AND s.EndDay IS NOT NULL AND s.EndDay >= s.StartDay
                    THEN DATEDIFF(DAY, s.StartDay, s.EndDay) + 1 ELSE 1 END,
               CASE WHEN @AsOfDate >= COALESCE(s.EndDay, s.StartDay) THEN 1
                    WHEN @AsOfDate < COALESCE(s.StartDay, s.EndDay) THEN 0
                    ELSE CAST(DATEDIFF(DAY, s.StartDay, @AsOfDate) + 1 AS DECIMAL(38, 12))
                         / (DATEDIFF(DAY, s.StartDay, s.EndDay) + 1) END
        FROM app.KeyDeliverableBaseline AS kb
        JOIN app.KeyDeliverable AS k ON k.KeyDeliverableId = kb.KeyDeliverableId AND k.ProjectId = @ProjectId
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, k.VisibilityScope) AS v
        CROSS APPLY (SELECT CAST(kb.PlannedStart AS DATE) AS StartDay,
                            CAST(kb.PlannedEnd AS DATE) AS EndDay) AS s
        WHERE @CanReadDeliverables = 1 AND kb.ProjectBaselineId = @BaselineId AND v.CanSee = 1
          AND kb.IsSummary = 0 AND COALESCE(s.StartDay, s.EndDay) IS NOT NULL;

        DECLARE @PlanByBudget BIT = CASE WHEN EXISTS (SELECT 1 FROM @Planned WHERE Budget > 0) THEN 1 ELSE 0 END;
        SET @PlannedFraction =
            (SELECT SUM(CAST(CASE WHEN @PlanByBudget = 1 THEN ISNULL(Budget, 0) ELSE SpanDays END AS DECIMAL(38, 12))
                        * Share)
                    / NULLIF(SUM(CAST(CASE WHEN @PlanByBudget = 1 THEN ISNULL(Budget, 0) ELSE SpanDays END
                                      AS DECIMAL(38, 12))), 0)
             FROM @Planned);
    END
    ELSE
        SET @PlannedFraction =
            (SELECT SUM(CAST(p.BeforeTax AS DECIMAL(38, 12))
                        * CASE WHEN @AsOfDate < p.YearStart THEN 0
                               WHEN DATEDIFF(DAY, p.YearStart, @AsOfDate) + 1 >= p.YearDays THEN 1
                               ELSE CAST(DATEDIFF(DAY, p.YearStart, @AsOfDate) + 1 AS DECIMAL(38, 12)) / p.YearDays END)
                    / NULLIF(SUM(CAST(p.BeforeTax AS DECIMAL(38, 12))), 0)
             FROM @Plan AS p);

    DECLARE @AcInvoices DECIMAL(19, 2) =
        CASE WHEN @CanReadTaxInvoices = 1 THEN
            ISNULL((SELECT SUM(CASE WHEN f.BudgetIncludesTax = 1
                                    THEN CAST(ROUND(t.Amount * (1 + t.TaxRate), 2) AS DECIMAL(19, 2))
                                    ELSE t.Amount END)
                    FROM app.FinancialTransaction AS t
                    JOIN app.FinancialLine AS l ON l.FinancialLineId = t.FinancialLineId AND l.IsDeleted = 0
                    JOIN app.Financial AS f ON f.FinancialId = l.FinancialId AND f.IsDeleted = 0
                    WHERE f.ProjectId = @ProjectId AND t.IsDeleted = 0
                      AND t.TransactionKind = 'actual' AND t.IsForecast = 0
                      AND t.TransactionDate <= @AsOfDate), 0) END;
    DECLARE @AcLabour DECIMAL(19, 2) =
        CASE WHEN @CanReadActivities = 1 THEN
            ISNULL((SELECT SUM(CAST(ROUND(da.TimeSpent * da.HourlyRateSnapshot, 2) AS DECIMAL(19, 2)))
                    FROM app.DailyActivity AS da
                    WHERE da.ProjectId = @ProjectId AND da.IsDeleted = 0 AND da.IsBillable = 1
                      AND da.TimeSpent > 0 AND da.HourlyRateSnapshot IS NOT NULL
                      AND CAST(COALESCE(da.ActivityDate, da.CompleteDate, da.RequestDate, da.CreatedAtUtc) AS DATE)
                          <= @AsOfDate), 0) END;

    DECLARE @Ac DECIMAL(19, 2) = CASE WHEN @Mixed = 1 OR @AcInvoices IS NULL THEN NULL
                                     ELSE @AcInvoices + ISNULL(@AcLabour, 0) END;
    DECLARE @Ev DECIMAL(19, 2) = CAST(ROUND(@Bac * @EarnedFraction, 2) AS DECIMAL(19, 2));
    DECLARE @Pv DECIMAL(19, 2) = CAST(ROUND(@Bac * @PlannedFraction, 2) AS DECIMAL(19, 2));

    DECLARE @Cpi DECIMAL(38, 12) = CAST(@Ev AS DECIMAL(38, 12)) / NULLIF(@Ac, 0);
    DECLARE @Spi DECIMAL(38, 12) = CAST(@Ev AS DECIMAL(38, 12)) / NULLIF(@Pv, 0);
    DECLARE @Eac DECIMAL(19, 2) = CAST(ROUND(CAST(@Bac AS DECIMAL(38, 12)) / NULLIF(@Cpi, 0), 2) AS DECIMAL(19, 2));

    SELECT @ProjectId AS ProjectId,
           @AsOfDate AS AsOfDate,
           CASE WHEN @Currencies = 1
                THEN (SELECT TOP (1) CurrencyCode FROM app.Financial
                      WHERE ProjectId = @ProjectId AND IsDeleted = 0) END AS CurrencyCode,
           @Mixed AS MixedCurrency,
           @BacSource AS BacSource,
           CASE WHEN @BaselineId IS NOT NULL THEN 'baseline' ELSE 'financial' END AS PvSource,
           @BaselineId AS ProjectBaselineId,
           @CanReadDeliverables AS CanReadDeliverables,
           @CanReadTaxInvoices AS CanReadTransactions,
           @CanReadActivities AS LabourIncluded,
           @Bac AS BAC,
           @Pv AS PV,
           @Ev AS EV,
           @Ac AS AC,
           CASE WHEN @Mixed = 1 THEN NULL ELSE @AcLabour END AS AcLabour,
           CAST(ROUND(@Cpi, 6) AS DECIMAL(19, 6)) AS CPI,
           CAST(ROUND(@Spi, 6) AS DECIMAL(19, 6)) AS SPI,
           @Eac AS EAC,
           CAST(@Eac - @Ac AS DECIMAL(19, 2)) AS ETC,
           CAST(@Bac - @Eac AS DECIMAL(19, 2)) AS VAC,
           CAST(ROUND((CAST(@Bac AS DECIMAL(38, 12)) - @Ev) / NULLIF(@Bac - @Ac, 0), 6) AS DECIMAL(19, 6)) AS TCPI,
           CAST(ROUND(@EarnedFraction * 100, 2) AS DECIMAL(9, 2)) AS PercentComplete,
           (SELECT SUM(PlannedHours) FROM @Leaves) AS PlannedHours,
           (SELECT SUM(ActualHours) FROM @Leaves) AS ActualHours;

    SELECT KeyDeliverableId, ItemName, Budget, Completion, PlannedHours, ActualHours
    FROM @Leaves
    ORDER BY KeyDeliverableId;

    DECLARE @FirstWeek DATE = DATEADD(WEEK, -7, DATEADD(DAY, -((DATEDIFF(DAY, '19000101', @AsOfDate)) % 7), @AsOfDate));
    WITH weeks AS (
        SELECT 0 AS N UNION ALL SELECT N + 1 FROM weeks WHERE N < 7
    )
    SELECT DATEADD(WEEK, w.N, @FirstWeek) AS WeekStart,
           CASE WHEN @CanReadActivities = 1 THEN
               ISNULL((SELECT SUM(da.TimeSpent) FROM app.DailyActivity AS da
                       WHERE da.ProjectId = @ProjectId AND da.IsDeleted = 0
                         AND CAST(COALESCE(da.ActivityDate, da.CompleteDate, da.RequestDate, da.CreatedAtUtc) AS DATE)
                             >= DATEADD(WEEK, w.N, @FirstWeek)
                         AND CAST(COALESCE(da.ActivityDate, da.CompleteDate, da.RequestDate, da.CreatedAtUtc) AS DATE)
                             < DATEADD(WEEK, w.N + 1, @FirstWeek)
                         AND CAST(COALESCE(da.ActivityDate, da.CompleteDate, da.RequestDate, da.CreatedAtUtc) AS DATE)
                             <= @AsOfDate), 0) END AS Hours
    FROM weeks AS w
    ORDER BY w.N;
END;
GO
