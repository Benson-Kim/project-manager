-- usp_KeyDeliverable_GetFile — one live attachment of a work-breakdown item, with what the download handler
-- needs to stream it (Sha256, StoragePath). THROW 50001 NOT_FOUND.
-- Access: Manager + 'key-deliverables:update' (read: Viewer + 'key-deliverables:read'). Shaped like usp_DailyActivity_GetFile (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_KeyDeliverable_GetFile
    @FileAttachmentId INT,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @KeyDeliverableId INT;
    SELECT @KeyDeliverableId = l.KeyDeliverableId
    FROM app.KeyDeliverableFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    WHERE l.FileAttachmentId = @FileAttachmentId AND f.IsDeleted = 0;
    IF @KeyDeliverableId IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;

    EXEC dbo.usp_KeyDeliverable_AssertAccess
         @KeyDeliverableId = @KeyDeliverableId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'key-deliverables:read';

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
