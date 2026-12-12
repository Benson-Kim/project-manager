-- usp_FinancialDocument_Delete - remove a document from a financial's checklist (ADR-0030) with
-- its attachments (soft delete, one transaction; the bytes stay until the orphan sweep, ADR-0026
-- section 5). RowVer concurrency (CONFLICT 50002, NOT_FOUND 50001).
-- Access: Manager with 'financials:delete' on the financial's project. Audited in-transaction.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_FinancialDocument_Delete
    @FinancialDocumentId INT,
    @RowVer              BIGINT,
    @ActorUserId         INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @FinancialId INT, @DocName NVARCHAR(255);
    SELECT @FinancialId = FinancialId, @DocName = NULLIF(LEFT(LTRIM(RTRIM([Name])), 255), N'')
    FROM app.FinancialDocument
    WHERE FinancialDocumentId = @FinancialDocumentId AND IsDeleted = 0;
    IF @FinancialId IS NULL
        THROW 50001, N'NOT_FOUND:Document not found', 1;

    DECLARE @Lock INT, @ProjectId INT;
    SELECT @Lock = FinancialId, @ProjectId = ProjectId FROM app.Financial WITH (UPDLOCK, HOLDLOCK)
    WHERE FinancialId = @FinancialId AND IsDeleted = 0;
    IF @Lock IS NULL
        THROW 50001, N'NOT_FOUND:Financial not found', 1;

    EXEC dbo.usp_FinancialDocument_AssertAccess
         @FinancialDocumentId = @FinancialDocumentId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'financials:delete';

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT * FROM dbo.ufn_FinancialDocument_Row(@FinancialDocumentId) FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    UPDATE app.FinancialDocument SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    WHERE FinancialDocumentId = @FinancialDocumentId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.FinancialDocument WHERE FinancialDocumentId = @FinancialDocumentId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Document not found', 1;
        THROW 50002, N'CONFLICT:The document was changed by someone else', 1;
    END;

    DECLARE @RemovedFiles TABLE (FileAttachmentId INT PRIMARY KEY);
    UPDATE f SET IsDeleted = 1, DeletedAtUtc = @Now, DeletedBy = @ActorUserId
    OUTPUT inserted.FileAttachmentId INTO @RemovedFiles
    FROM app.FileAttachment AS f
    JOIN app.FinancialDocumentFile AS l ON l.FileAttachmentId = f.FileAttachmentId
    WHERE l.FinancialDocumentId = @FinancialDocumentId AND f.IsDeleted = 0;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson)
    SELECT @ActorUserId, N'Delete', N'app.FileAttachment', CAST(r.FileAttachmentId AS NVARCHAR(64)),
           @ProjectId, NULLIF(LEFT(f2.FileName, 255), N''),
           (SELECT f.FileAttachmentId, @FinancialDocumentId AS FinancialDocumentId,
                   f.ProjectId, f.FileName, f.ContentType, f.SizeBytes, f.Sha256, f.StorageLocation
            FROM app.FileAttachment AS f WHERE f.FileAttachmentId = r.FileAttachmentId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM @RemovedFiles AS r
    JOIN app.FileAttachment AS f2 ON f2.FileAttachmentId = r.FileAttachmentId;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.FinancialDocument', CAST(@FinancialDocumentId AS NVARCHAR(64)), @ProjectId, @DocName, @Before);

    COMMIT;
END;
GO
