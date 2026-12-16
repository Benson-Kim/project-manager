-- usp_Financial_ExportProject — every financial of one project and the child rows needed by the
-- project-wide CSV export (ADR-0029, ADR-0030) in a single round-trip:
--   1. Financials (ufn_Financial_Row) ordered by Title, FinancialId
--   2. Tax profiles + rate steps JSON (gated by financial-tax-invoices permission)
--   3. Budget lines with SupplierId, KeyDeliverableId, and actor-scoped WbsBudget
--   4. Line fiscal-year amounts
--   5. Transactions (gated by financial-tax-invoices permission)
--   6. Document checklist items
--   7. Project suppliers referenced or selectable (gated by suppliers permission)
-- Access: Viewer with financials:read on the project (dbo.usp_Project_AssertAccess).
-- Entity app.Financial. Module: financials (#8).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Financial_ExportProject
    @ProjectId   INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'financials:read';

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @CanReadTaxInvoices BIT =
        ISNULL((SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'financial-tax-invoices')), 0);

    DECLARE @Targets TABLE (
        FinancialId INT PRIMARY KEY,
        Title       NVARCHAR(150) NULL
    );

    INSERT INTO @Targets (FinancialId, Title)
    SELECT f.FinancialId, f.Title
    FROM app.Financial AS f
    WHERE f.ProjectId = @ProjectId AND f.IsDeleted = 0
    ORDER BY f.Title ASC, f.FinancialId ASC;

    SELECT r.*
    FROM @Targets AS tgt
    CROSS APPLY dbo.ufn_Financial_Row(tgt.FinancialId) AS r
    ORDER BY tgt.Title ASC, tgt.FinancialId ASC;

    SELECT p.FinancialId,
           p.FinancialTaxProfileId,
           p.[Name],
           p.Rate,
           p.SortOrder,
           ISNULL((SELECT r.FromFiscalYear AS fromFiscalYear, r.Rate AS rate
                   FROM app.FinancialTaxProfileRate AS r
                   WHERE r.FinancialTaxProfileId = p.FinancialTaxProfileId
                   ORDER BY r.FromFiscalYear
                   FOR JSON PATH), N'[]') AS Steps,
           CAST(p.RowVer AS BIGINT) AS RowVer
    FROM app.FinancialTaxProfile AS p
    JOIN @Targets AS tgt ON tgt.FinancialId = p.FinancialId
    WHERE p.IsDeleted = 0
      AND @CanReadTaxInvoices = 1
    ORDER BY p.FinancialId, p.SortOrder, p.FinancialTaxProfileId;

    SELECT l.FinancialId,
           l.FinancialLineId,
           l.[Section],
           l.[Description],
           l.CostCategory,
           l.FundingSource,
           l.Supplier,
           l.GlAccount,
           l.FinancialTaxProfileId,
           l.IsRecurrent,
           l.Comments,
           l.SortOrder,
           l.StageId,
           l.SupplierId,
           l.KeyDeliverableId,
           w.WbsBudget,
           CAST(l.RowVer AS BIGINT) AS RowVer
    FROM app.FinancialLine AS l
    JOIN @Targets AS tgt ON tgt.FinancialId = l.FinancialId
    LEFT JOIN dbo.ufn_Financial_WbsBudget(@ActorRole, @ActorUserId, @ProjectId) AS w
      ON w.KeyDeliverableId = l.KeyDeliverableId
    WHERE l.IsDeleted = 0
    ORDER BY l.FinancialId,
             CASE l.[Section] WHEN 'operating' THEN 1 WHEN 'capital' THEN 2 ELSE 3 END,
             l.SortOrder,
             l.FinancialLineId;

    SELECT l.FinancialId,
           a.FinancialLineId,
           a.FiscalYear,
           a.Amount
    FROM app.FinancialLineAmount AS a
    JOIN app.FinancialLine AS l ON l.FinancialLineId = a.FinancialLineId
    JOIN @Targets AS tgt ON tgt.FinancialId = l.FinancialId
    WHERE l.IsDeleted = 0
    ORDER BY l.FinancialId, a.FinancialLineId, a.FiscalYear;

    SELECT l.FinancialId,
           t.FinancialTransactionId,
           t.FinancialLineId,
           t.FiscalYear,
           CONVERT(CHAR(10), t.TransactionDate, 23) AS TransactionDate,
           t.Reference,
           t.[Description],
           t.Amount,
           t.TaxRate,
           t.TransactionKind,
           t.CommitmentId,
           t.PurchaseOrderRef,
           t.SupplierId,
           t.IsForecast,
           CAST(t.RowVer AS BIGINT) AS RowVer
    FROM app.FinancialTransaction AS t
    JOIN app.FinancialLine AS l ON l.FinancialLineId = t.FinancialLineId
    JOIN @Targets AS tgt ON tgt.FinancialId = l.FinancialId
    WHERE l.IsDeleted = 0 AND t.IsDeleted = 0
      AND @CanReadTaxInvoices = 1
    ORDER BY l.FinancialId, t.TransactionDate, t.FinancialTransactionId;

    SELECT d.FinancialId,
           d.FinancialDocumentId,
           d.[Name],
           d.IsRequired,
           d.ReasonNotCreated,
           d.Suggestions,
           d.SortOrder,
           (SELECT COUNT(*) FROM app.FinancialDocumentFile AS df
            JOIN app.FileAttachment AS f ON f.FileAttachmentId = df.FileAttachmentId
            WHERE df.FinancialDocumentId = d.FinancialDocumentId AND f.IsDeleted = 0) AS FileCount,
           CAST(d.RowVer AS BIGINT) AS RowVer
    FROM app.FinancialDocument AS d
    JOIN @Targets AS tgt ON tgt.FinancialId = d.FinancialId
    WHERE d.IsDeleted = 0
    ORDER BY d.FinancialId, d.SortOrder, d.FinancialDocumentId;

    SELECT s.SupplierId,
           s.SupplierName,
           CONVERT(CHAR(10), s.ContractStartDate, 23) AS ContractStartDate,
           CONVERT(CHAR(10), s.ContractEndDate, 23) AS ContractEndDate,
           s.IsDeleted
    FROM app.Supplier AS s
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'suppliers') AS scr
    WHERE s.ProjectId = @ProjectId
      AND scr.CanRead = 1
      AND (s.IsDeleted = 0
           OR EXISTS (SELECT 1 FROM app.FinancialLine AS l
                      JOIN @Targets AS tgt ON tgt.FinancialId = l.FinancialId
                      WHERE l.IsDeleted = 0 AND l.SupplierId = s.SupplierId)
           OR EXISTS (SELECT 1 FROM app.FinancialTransaction AS t
                      JOIN app.FinancialLine AS l ON l.FinancialLineId = t.FinancialLineId
                      JOIN @Targets AS tgt ON tgt.FinancialId = l.FinancialId
                      WHERE l.IsDeleted = 0 AND t.IsDeleted = 0 AND t.SupplierId = s.SupplierId))
    ORDER BY s.SupplierName ASC, s.SupplierId ASC;
END;
GO
