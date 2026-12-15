-- usp_Supplier_ListFiles — the live attachments of a supplier, newest first.
-- Access: Manager + 'suppliers:update' (read: Viewer + 'suppliers:read'). Shaped like usp_DailyActivity_ListFiles (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Supplier_ListFiles
    @SupplierId      INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;

    EXEC dbo.usp_Supplier_AssertAccess
         @SupplierId = @SupplierId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'suppliers:read';

    SELECT f.FileAttachmentId,
           f.FileName,
           f.ContentType,
           f.SizeBytes,
           f.StorageLocation,
           f.CreatedAtUtc,
           u.DisplayName AS CreatedByName,
           CAST(f.RowVer AS BIGINT) AS RowVer
    FROM app.SupplierFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    LEFT JOIN auth.[User] u ON u.UserId = f.CreatedBy
    WHERE l.SupplierId = @SupplierId AND f.IsDeleted = 0
    ORDER BY f.CreatedAtUtc DESC, f.FileAttachmentId DESC;
END;
GO
