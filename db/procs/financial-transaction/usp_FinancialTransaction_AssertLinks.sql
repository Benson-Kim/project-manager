-- usp_FinancialTransaction_AssertLinks - checks what a purchase order or an invoice points at, inside
-- usp_FinancialTransaction_Create / _Update's transaction, after their access check and under their
-- update lock on the financial row, so no other write can move what it reads (VALIDATION 50004):
--   @TransactionKind 'committed' (a purchase order) or 'actual' (an invoice). A purchase order is a
--     positive amount and draws down nothing.
--   @CommitmentId, on an invoice only: a live purchase order of the SAME financial, never the row
--     itself.
--   @SupplierId: a live supplier of the financial's project. An update may keep the supplier it
--     already has (@CurrentSupplierId) even after that supplier was deleted, so an old invoice stays
--     editable without rewriting who it paid.
--   @FinancialTransactionId (updates): a purchase order that invoices still draw down stays one.
-- Refuses to run outside a transaction.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_FinancialTransaction_AssertLinks
    @FinancialId            INT,
    @ProjectId              INT,
    @TransactionKind        VARCHAR(10),
    @Amount                 DECIMAL(19,2),
    @CommitmentId           INT,
    @SupplierId             INT,
    @FinancialTransactionId INT = NULL,
    @CurrentSupplierId      INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    IF @@TRANCOUNT = 0
        THROW 50999, N'INTERNAL:usp_FinancialTransaction_AssertLinks runs inside a transaction', 1;

    IF ISNULL(@TransactionKind, '') NOT IN ('committed', 'actual')
        THROW 50004, N'VALIDATION:The kind must be committed or actual', 1;

    IF @TransactionKind = 'committed'
    BEGIN
        IF @Amount <= 0
            THROW 50004, N'VALIDATION:A purchase order must be a positive amount', 1;
        IF @CommitmentId IS NOT NULL
            THROW 50004, N'VALIDATION:A purchase order cannot draw down another one', 1;
    END;

    IF @TransactionKind = 'actual' AND @FinancialTransactionId IS NOT NULL
       AND EXISTS (SELECT 1 FROM app.FinancialTransaction
                   WHERE CommitmentId = @FinancialTransactionId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:Invoices still draw down this purchase order', 1;

    IF @CommitmentId IS NOT NULL
       AND (@CommitmentId = @FinancialTransactionId
            OR NOT EXISTS (SELECT 1
                           FROM app.FinancialTransaction AS c
                           JOIN app.FinancialLine AS l ON l.FinancialLineId = c.FinancialLineId
                           WHERE c.FinancialTransactionId = @CommitmentId
                             AND c.IsDeleted = 0 AND c.TransactionKind = 'committed'
                             AND l.FinancialId = @FinancialId AND l.IsDeleted = 0))
        THROW 50004, N'VALIDATION:The purchase order does not belong to this financial', 1;

    IF @SupplierId IS NOT NULL
       AND NOT (@SupplierId = @CurrentSupplierId
                AND EXISTS (SELECT 1 FROM app.Supplier
                            WHERE SupplierId = @SupplierId AND ProjectId = @ProjectId))
       AND NOT EXISTS (SELECT 1 FROM app.Supplier
                       WHERE SupplierId = @SupplierId AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:The supplier does not belong to this project', 1;
END;
GO
