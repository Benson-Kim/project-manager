-- usp_FinancialTransaction_Delete - soft-delete an invoice (ADR-0029). RowVer concurrency
-- (CONFLICT 50002, NOT_FOUND 50001). Access: Manager, or a per-person grant, on section
-- 'financial-tax-invoices' (delete) of the row's project. Audited in-transaction.
-- A purchase order that live invoices still draw down is kept (VALIDATION 50004): checked under an
-- update lock on the financial row, the lock every transaction write takes first.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FinancialTransaction_Delete
    @FinancialTransactionId INT,
    @RowVer                 BIGINT,
    @ActorUserId            INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @FinancialId INT, @DisplayName NVARCHAR(255);
    SELECT @FinancialId = l.FinancialId,
           @DisplayName = NULLIF(LEFT(COALESCE(NULLIF(LTRIM(RTRIM(t.Reference)), N''),
                                               NULLIF(LTRIM(RTRIM(t.[Description])), N''),
                                               CAST(t.Amount AS NVARCHAR(32))), 255), N'')
    FROM app.FinancialTransaction AS t
    JOIN app.FinancialLine AS l ON l.FinancialLineId = t.FinancialLineId
    WHERE t.FinancialTransactionId = @FinancialTransactionId AND t.IsDeleted = 0 AND l.IsDeleted = 0;
    IF @FinancialId IS NULL
        THROW 50001, N'NOT_FOUND:Transaction not found', 1;

    DECLARE @ProjectId INT;
    EXEC dbo.usp_Financial_AssertAccess
         @FinancialId = @FinancialId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'financial-tax-invoices:delete',
         @ProjectId = @ProjectId OUTPUT;

    BEGIN TRAN;

    IF NOT EXISTS (SELECT 1 FROM app.Financial WITH (UPDLOCK, HOLDLOCK)
                   WHERE FinancialId = @FinancialId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Financial not found', 1;

    IF EXISTS (SELECT 1 FROM app.FinancialTransaction
               WHERE CommitmentId = @FinancialTransactionId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:Invoices still draw down this purchase order', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT * FROM dbo.ufn_FinancialTransaction_Row(@FinancialTransactionId) FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.FinancialTransaction SET IsDeleted = 1, DeletedAtUtc = SYSUTCDATETIME(), DeletedBy = @ActorUserId
    WHERE FinancialTransactionId = @FinancialTransactionId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.FinancialTransaction WHERE FinancialTransactionId = @FinancialTransactionId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Transaction not found', 1;
        THROW 50002, N'CONFLICT:The transaction was changed by someone else', 1;
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.FinancialTransaction', CAST(@FinancialTransactionId AS NVARCHAR(64)),
            @ProjectId, @DisplayName, @Before);

    COMMIT;
END;
GO
