-- usp_BoardCard_CanAddFile — the pre-flight check before an upload to a board card: the
-- owner is live and the actor may attach to it. Answers the project the file would count against
-- and the bytes it already holds, so the upload handler can refuse an oversize file before
-- writing it.
-- Access: Contributor + 'boards:update' (read: Viewer + 'boards:read'). Shaped like usp_DailyActivity_CanAddFile (ADR-0026, ADR-0091).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_BoardCard_CanAddFile
    @BoardCardId     INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @LockedOwner INT;
    SELECT @LockedOwner = b.BoardId
    FROM app.Board AS b WITH (UPDLOCK, HOLDLOCK)
    WHERE b.IsDeleted = 0
      AND b.BoardId = (SELECT c.BoardId FROM app.BoardCard AS c
                       WHERE c.BoardCardId = @BoardCardId AND c.IsDeleted = 0);
    IF @LockedOwner IS NULL
        THROW 50001, N'NOT_FOUND:Card not found', 1;

    DECLARE @ProjectId INT =
        (SELECT b.ProjectId FROM app.BoardCard AS c JOIN app.Board AS b ON b.BoardId = c.BoardId
         WHERE c.BoardCardId = @BoardCardId);

    DECLARE @AccessBoardId INT;
    SELECT @AccessBoardId = c.BoardId
    FROM app.BoardCard AS c
    JOIN app.Board AS b ON b.BoardId = c.BoardId AND b.IsDeleted = 0
    WHERE c.BoardCardId = @BoardCardId AND c.IsDeleted = 0;
    IF @AccessBoardId IS NULL
        THROW 50001, N'NOT_FOUND:Card not found', 1;

    EXEC dbo.usp_Board_AssertAccess
         @BoardId = @AccessBoardId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'boards:update';

    DECLARE @UsedBytes BIGINT =
        ISNULL((SELECT SUM(SizeBytes) FROM app.FileAttachment
                WHERE IsDeleted = 0
                  AND ((@ProjectId IS NOT NULL AND ProjectId = @ProjectId)
                       OR (@ProjectId IS NULL AND ProjectId IS NULL AND CreatedBy = @ActorUserId))), 0);

    COMMIT;

    SELECT @ProjectId AS ProjectId,
           @UsedBytes AS UsedBytes;
END;
GO
