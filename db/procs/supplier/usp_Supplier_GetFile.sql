-- usp_Supplier_GetFile — one live attachment of a supplier, with what the download handler
-- needs to stream it (Sha256, StoragePath). THROW 50001 NOT_FOUND.
-- Access: Manager + 'suppliers:update' (read: Viewer + 'suppliers:read'). Shaped like usp_DailyActivity_GetFile (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Supplier_GetFile
    @FileAttachmentId INT,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @SupplierId INT;
    SELECT @SupplierId = l.SupplierId
    FROM app.SupplierFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    WHERE l.FileAttachmentId = @FileAttachmentId AND f.IsDeleted = 0;
    IF @SupplierId IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;

    EXEC dbo.usp_Supplier_AssertAccess
         @SupplierId = @SupplierId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'suppliers:read';

    SELECT FileAttachmentId,
           FileName,
           ContentType,
           SizeBytes,
           Sha256,
           StoragePath,
           StorageLocation
    FROM app.FileAttachment
    WHERE FileAttachmentId = @FileAttachmentId;
END;
GO
