-- usp_Financial_GetReconciliation - what a project's money figures say, side by side, so the drift
-- between them can be seen and fixed: the charter estimate, the WBS, and each financial's authorised
-- budget and plan. The plan totals are computed by the calculator engine from sets 3-5 (escalated
-- recurrent years and tax per year), never re-implemented here.
--   1. one row: the charter's FinancingCost and RecurrentCost and the project's RowVer (for "Update
--      charter estimate"); WbsTotalBudget, the live leaves' budgets the actor may read (NULL when
--      'key-deliverables' is denied or nothing has a budget); the live financials' one CurrencyCode
--      (NULL when they use several) and MixedCurrency, so amounts in different currencies are never
--      added up; FinancialCount.
--   2. each live financial: its currency, authorised Budget and whether it includes tax, horizon,
--      escalation rate, how many of its lines came from a WBS item and how many of those no longer
--      add up to that item's budget (OutOfSyncLines: what usp_FinancialLine_SyncFromWbs would change).
--   3. their live lines, 4. those lines' typed amounts, 5. their live tax profiles with rate steps as
--      JSON (none when 'financial-tax-invoices' is denied, as usp_Financial_GetSheet does).
-- Access: Viewer with 'financials:read' on the project (NOT_FOUND 50001, FORBIDDEN_ROW 50003).
-- No transaction: a read, re-run after every write.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Financial_GetReconciliation
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'financials:read';

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @CanReadTaxInvoices BIT =
        ISNULL((SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'financial-tax-invoices')), 0);

    DECLARE @Currencies INT =
        (SELECT COUNT(DISTINCT CurrencyCode) FROM app.Financial WHERE ProjectId = @ProjectId AND IsDeleted = 0);

    SELECT p.ProjectId,
           CAST(p.FinancingCost AS DECIMAL(19, 2)) AS CharterFinancingCost,
           CAST(p.RecurrentCost AS DECIMAL(19, 2)) AS CharterRecurrentCost,
           (SELECT SUM(w.WbsBudget)
            FROM dbo.ufn_Financial_WbsBudget(@ActorRole, @ActorUserId, @ProjectId) AS w
            WHERE w.IsLeaf = 1) AS WbsTotalBudget,
           CASE WHEN @Currencies = 1
                THEN (SELECT TOP (1) CurrencyCode FROM app.Financial
                      WHERE ProjectId = @ProjectId AND IsDeleted = 0) END AS CurrencyCode,
           CAST(CASE WHEN @Currencies > 1 THEN 1 ELSE 0 END AS BIT) AS MixedCurrency,
           (SELECT COUNT(*) FROM app.Financial WHERE ProjectId = @ProjectId AND IsDeleted = 0) AS FinancialCount,
           CAST(p.RowVer AS BIGINT) AS RowVer
    FROM app.Project AS p
    WHERE p.ProjectId = @ProjectId AND p.IsDeleted = 0;

    SELECT f.FinancialId, f.Title, f.CurrencyCode, f.Budget, f.BudgetIncludesTax,
           f.FirstFiscalYear, f.HorizonYears, f.EscalationRate,
           ISNULL(x.LinkedLines, 0) AS LinkedLines,
           ISNULL(x.OutOfSyncLines, 0) AS OutOfSyncLines
    FROM app.Financial AS f
    OUTER APPLY (
        SELECT COUNT(*) AS LinkedLines,
               SUM(CASE WHEN l.IsRecurrent = 0 AND w.WbsBudget IS NOT NULL
                             AND ISNULL(t.Total, 0) <> w.WbsBudget THEN 1 ELSE 0 END) AS OutOfSyncLines
        FROM app.FinancialLine AS l
        LEFT JOIN app.KeyDeliverable AS k
          ON k.KeyDeliverableId = l.KeyDeliverableId AND k.ProjectId = @ProjectId AND k.IsDeleted = 0
        LEFT JOIN dbo.ufn_Financial_WbsBudget(@ActorRole, @ActorUserId, @ProjectId) AS w
          ON w.KeyDeliverableId = k.KeyDeliverableId
        OUTER APPLY (SELECT SUM(a.Amount) AS Total FROM app.FinancialLineAmount AS a
                     WHERE a.FinancialLineId = l.FinancialLineId) AS t
        WHERE l.FinancialId = f.FinancialId AND l.IsDeleted = 0 AND l.KeyDeliverableId IS NOT NULL
    ) AS x
    WHERE f.ProjectId = @ProjectId AND f.IsDeleted = 0
    ORDER BY f.Title, f.FinancialId;

    SELECT l.FinancialId, l.FinancialLineId, l.[Section], l.FinancialTaxProfileId, l.IsRecurrent
    FROM app.FinancialLine AS l
    JOIN app.Financial AS f ON f.FinancialId = l.FinancialId
    WHERE f.ProjectId = @ProjectId AND f.IsDeleted = 0 AND l.IsDeleted = 0
    ORDER BY l.FinancialId, l.FinancialLineId;

    SELECT a.FinancialLineId, a.FiscalYear, a.Amount
    FROM app.FinancialLineAmount AS a
    JOIN app.FinancialLine AS l ON l.FinancialLineId = a.FinancialLineId
    JOIN app.Financial AS f ON f.FinancialId = l.FinancialId
    WHERE f.ProjectId = @ProjectId AND f.IsDeleted = 0 AND l.IsDeleted = 0
    ORDER BY a.FinancialLineId, a.FiscalYear;

    SELECT p.FinancialId, p.FinancialTaxProfileId, p.Rate,
           ISNULL((SELECT r.FromFiscalYear AS fromFiscalYear, r.Rate AS rate
                   FROM app.FinancialTaxProfileRate AS r
                   WHERE r.FinancialTaxProfileId = p.FinancialTaxProfileId
                   ORDER BY r.FromFiscalYear
                   FOR JSON PATH), N'[]') AS Steps
    FROM app.FinancialTaxProfile AS p
    JOIN app.Financial AS f ON f.FinancialId = p.FinancialId
    WHERE f.ProjectId = @ProjectId AND f.IsDeleted = 0 AND p.IsDeleted = 0
      AND @CanReadTaxInvoices = 1
    ORDER BY p.FinancialId, p.FinancialTaxProfileId;
END;
GO
