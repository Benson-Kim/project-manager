-- usp_Whiteboard_GetFile — one live picture of a whiteboard, for the download handler. The whiteboard
-- must be live and readable by the actor (Viewer + whiteboard:read).
-- THROW 50001 NOT_FOUND | 50003 FORBIDDEN_ROW; the handler answers 404 to both.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Whiteboard_GetFile
    @FileAttachmentId INT,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @WhiteboardId INT;
    SELECT @WhiteboardId = l.WhiteboardId
    FROM app.WhiteboardFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    WHERE l.FileAttachmentId = @FileAttachmentId AND f.IsDeleted = 0;
    IF @WhiteboardId IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;

    DECLARE @ProjectId INT;
    SELECT @ProjectId = ProjectId
    FROM app.Whiteboard
    WHERE WhiteboardId = @WhiteboardId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Whiteboard not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'whiteboard:read', @AllowProjectless = 1;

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
