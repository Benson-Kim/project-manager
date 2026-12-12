-- usp_Financial_GetSheet - everything the calculator needs for one financial (ADR-0029):
--   1. dbo.ufn_Financial_Row
--   2. live tax profiles in SortOrder, each with its rate steps as JSON [{fromFiscalYear, rate}]
--   3. live lines in section, SortOrder, with the WBS item a line came from and that item's rolled-up
--      budget as the actor may read it (dbo.ufn_Financial_WbsBudget; NULL when hidden or unbudgeted)
--   4. typed amounts of those lines
--   5. live transactions of those lines, by date: invoices ('actual') and purchase orders
--      ('committed'), with the purchase order an invoice draws down and the supplier
--   6. live checklist documents in SortOrder (ADR-0030), with their live attachment count
--   7. the live attachments of those documents, newest first, shaped like usp_<Owner>_ListFiles
--   8. the project's suppliers a line or transaction may name (live ones) or names (even deleted),
--      with their contract dates; none when 'suppliers' is denied to the actor
--   9. the project's live management stages, so a budget line can be placed in one (migration 123);
--      empty for a project that is not run in stages
-- Access: Viewer on its project (usp_Financial_AssertAccess; NOT_FOUND 50001, FORBIDDEN_ROW 50003).
-- No transaction: a read that held shared locks under REPEATABLE READ blocked writers, and a
-- cancelled request left it open on the pooled connection (LESSONS 30). Pages re-read after
-- every write, so a write landing between two sets only shows on the next read.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Financial_GetSheet
    @FinancialId INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ProjectId INT;
    EXEC dbo.usp_Financial_AssertAccess
         @FinancialId = @FinancialId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'financials:read', @ProjectId = @ProjectId OUTPUT;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    DECLARE @CanReadTaxInvoices BIT =
        ISNULL((SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'financial-tax-invoices')), 0);

    SELECT * FROM dbo.ufn_Financial_Row(@FinancialId);

    SELECT p.FinancialTaxProfileId, p.[Name], p.Rate, p.SortOrder,
           ISNULL((SELECT r.FromFiscalYear AS fromFiscalYear, r.Rate AS rate
                   FROM app.FinancialTaxProfileRate AS r
                   WHERE r.FinancialTaxProfileId = p.FinancialTaxProfileId
                   ORDER BY r.FromFiscalYear
                   FOR JSON PATH), N'[]') AS Steps,
           CAST(p.RowVer AS BIGINT) AS RowVer
    FROM app.FinancialTaxProfile AS p
    WHERE p.FinancialId = @FinancialId AND p.IsDeleted = 0
      AND @CanReadTaxInvoices = 1
    ORDER BY p.SortOrder, p.FinancialTaxProfileId;

    SELECT l.FinancialLineId, l.[Section], l.[Description], l.CostCategory, l.FundingSource, l.Supplier,
           l.GlAccount, l.FinancialTaxProfileId, l.IsRecurrent, l.Comments, l.SortOrder, l.StageId,
           l.SupplierId, l.KeyDeliverableId, w.WbsBudget,
           CAST(l.RowVer AS BIGINT) AS RowVer
    FROM app.FinancialLine AS l
    LEFT JOIN dbo.ufn_Financial_WbsBudget(@ActorRole, @ActorUserId, @ProjectId) AS w
      ON w.KeyDeliverableId = l.KeyDeliverableId
    WHERE l.FinancialId = @FinancialId AND l.IsDeleted = 0
    ORDER BY CASE l.[Section] WHEN 'operating' THEN 1 WHEN 'capital' THEN 2 ELSE 3 END,
             l.SortOrder, l.FinancialLineId;

    SELECT a.FinancialLineId, a.FiscalYear, a.Amount
    FROM app.FinancialLineAmount AS a
    JOIN app.FinancialLine AS l ON l.FinancialLineId = a.FinancialLineId
    WHERE l.FinancialId = @FinancialId AND l.IsDeleted = 0
    ORDER BY a.FinancialLineId, a.FiscalYear;

    SELECT t.FinancialTransactionId, t.FinancialLineId, t.FiscalYear,
           CONVERT(CHAR(10), t.TransactionDate, 23) AS TransactionDate,
           t.Reference, t.[Description], t.Amount, t.TaxRate, t.IsForecast,
           t.TransactionKind, t.CommitmentId, t.PurchaseOrderRef, t.SupplierId,
           CAST(t.RowVer AS BIGINT) AS RowVer
    FROM app.FinancialTransaction AS t
    JOIN app.FinancialLine AS l ON l.FinancialLineId = t.FinancialLineId
    WHERE l.FinancialId = @FinancialId AND l.IsDeleted = 0 AND t.IsDeleted = 0
      AND @CanReadTaxInvoices = 1
    ORDER BY t.TransactionDate, t.FinancialTransactionId;

    SELECT d.FinancialDocumentId, d.[Name], d.IsRequired, d.ReasonNotCreated, d.Suggestions, d.SortOrder,
           (SELECT COUNT(*) FROM app.FinancialDocumentFile AS l
            JOIN app.FileAttachment AS f ON f.FileAttachmentId = l.FileAttachmentId
            WHERE l.FinancialDocumentId = d.FinancialDocumentId AND f.IsDeleted = 0) AS FileCount,
           CAST(d.RowVer AS BIGINT) AS RowVer
    FROM app.FinancialDocument AS d
    WHERE d.FinancialId = @FinancialId AND d.IsDeleted = 0
    ORDER BY d.SortOrder, d.FinancialDocumentId;

    SELECT l.FinancialDocumentId,
           f.FileAttachmentId,
           f.FileName,
           f.ContentType,
           f.SizeBytes,
           f.StorageLocation,
           f.CreatedAtUtc,
           u.DisplayName AS CreatedByName,
           CAST(f.RowVer AS BIGINT) AS RowVer
    FROM app.FinancialDocumentFile AS l
    JOIN app.FinancialDocument AS d ON d.FinancialDocumentId = l.FinancialDocumentId
    JOIN app.FileAttachment AS f ON f.FileAttachmentId = l.FileAttachmentId
    LEFT JOIN auth.[User] AS u ON u.UserId = f.CreatedBy
    WHERE d.FinancialId = @FinancialId AND d.IsDeleted = 0 AND f.IsDeleted = 0
    ORDER BY f.CreatedAtUtc DESC, f.FileAttachmentId DESC;

    SELECT s.SupplierId, s.SupplierName,
           CONVERT(CHAR(10), s.ContractStartDate, 23) AS ContractStartDate,
           CONVERT(CHAR(10), s.ContractEndDate, 23) AS ContractEndDate,
           s.IsDeleted
    FROM app.Supplier AS s
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'suppliers') AS scr
    WHERE s.ProjectId = @ProjectId AND scr.CanRead = 1
      AND (s.IsDeleted = 0
           OR EXISTS (SELECT 1 FROM app.FinancialLine AS l
                      WHERE l.FinancialId = @FinancialId AND l.IsDeleted = 0 AND l.SupplierId = s.SupplierId)
           OR EXISTS (SELECT 1 FROM app.FinancialTransaction AS t
                      JOIN app.FinancialLine AS l ON l.FinancialLineId = t.FinancialLineId
                      WHERE l.FinancialId = @FinancialId AND t.IsDeleted = 0 AND t.SupplierId = s.SupplierId))
    ORDER BY s.SupplierName, s.SupplierId;

    SELECT s.StageId, s.StageNumber, s.[Name]
    FROM app.ProjectStage AS s
    JOIN app.Financial AS fin ON fin.ProjectId = s.ProjectId
    WHERE fin.FinancialId = @FinancialId AND s.IsDeleted = 0
    ORDER BY s.StageNumber, s.StageId;
END;
GO
