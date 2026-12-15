-- usp_BoardCard_ListFiles — the live attachments of a board card, newest first.
-- Access: Contributor + 'boards:update' (read: Viewer + 'boards:read'). Shaped like usp_DailyActivity_ListFiles (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_BoardCard_ListFiles
    @BoardCardId     INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @AccessBoardId INT;
    SELECT @AccessBoardId = c.BoardId
    FROM app.BoardCard AS c
    JOIN app.Board AS b ON b.BoardId = c.BoardId AND b.IsDeleted = 0
    WHERE c.BoardCardId = @BoardCardId AND c.IsDeleted = 0;
    IF @AccessBoardId IS NULL
        THROW 50001, N'NOT_FOUND:Card not found', 1;

    EXEC dbo.usp_Board_AssertAccess
         @BoardId = @AccessBoardId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'boards:read';

    SELECT f.FileAttachmentId,
           f.FileName,
           f.ContentType,
           f.SizeBytes,
           f.StorageLocation,
           f.CreatedAtUtc,
           u.DisplayName AS CreatedByName,
           CAST(f.RowVer AS BIGINT) AS RowVer
    FROM app.BoardCardFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    LEFT JOIN auth.[User] u ON u.UserId = f.CreatedBy
    WHERE l.BoardCardId = @BoardCardId AND f.IsDeleted = 0
    ORDER BY f.CreatedAtUtc DESC, f.FileAttachmentId DESC;
END;
GO
