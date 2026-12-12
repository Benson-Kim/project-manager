-- usp_Decision_GetFile — one live attachment of a decision, with what the download handler
-- needs to stream it (Sha256, StoragePath). THROW 50001 NOT_FOUND.
-- Access: Contributor + 'decisions:update' (read: Viewer + 'decisions:read'). Shaped like usp_DailyActivity_GetFile (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Decision_GetFile
    @FileAttachmentId INT,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @DecisionId INT;
    SELECT @DecisionId = l.DecisionId
    FROM app.DecisionFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    WHERE l.FileAttachmentId = @FileAttachmentId AND f.IsDeleted = 0;
    IF @DecisionId IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;

    EXEC dbo.usp_Decision_AssertAccess
         @DecisionId = @DecisionId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'decisions:read';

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
