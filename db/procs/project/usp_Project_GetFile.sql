-- usp_Project_GetFile — one live attachment of a project, with what the download handler
-- needs to stream it (Sha256, StoragePath). THROW 50001 NOT_FOUND.
-- Access: Manager on the project (read: Viewer). Shaped like usp_DailyActivity_GetFile (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_GetFile
    @FileAttachmentId INT,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ProjectId INT;
    SELECT @ProjectId = l.ProjectId
    FROM app.ProjectFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    WHERE l.FileAttachmentId = @FileAttachmentId AND f.IsDeleted = 0;
    IF @ProjectId IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @AllowProjectless = 0;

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
