-- usp_BoardCard_RemoveFile — soft-delete one attachment of a board card (the bytes stay
-- until the purge, so the recycle bin can bring it back). @RowVer guards a stale screen (409).
-- Access: Contributor + 'boards:update' (read: Viewer + 'boards:read'). Shaped like usp_DailyActivity_RemoveFile (ADR-0026, ADR-0091).
-- Lock order: the card's board row, as every card write takes it, then the attachment row. THROW 50001 | 50002 | 50003.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_BoardCard_RemoveFile
    @FileAttachmentId INT,
    @RowVer           BIGINT,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @BoardCardId INT, @FileProjectId INT, @DisplayName NVARCHAR(255);
    SELECT @BoardCardId = l.BoardCardId,
           @FileProjectId = f.ProjectId,
           @DisplayName = NULLIF(LEFT(f.FileName, 255), N'')
    FROM app.BoardCardFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    WHERE l.FileAttachmentId = @FileAttachmentId AND f.IsDeleted = 0;
    IF @BoardCardId IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;

    DECLARE @LockedOwner INT;
    SELECT @LockedOwner = b.BoardId
    FROM app.Board AS b WITH (UPDLOCK, HOLDLOCK)
    WHERE b.IsDeleted = 0
      AND b.BoardId = (SELECT c.BoardId FROM app.BoardCard AS c
                       WHERE c.BoardCardId = @BoardCardId AND c.IsDeleted = 0);
    IF @LockedOwner IS NULL
        THROW 50001, N'NOT_FOUND:Card not found', 1;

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

    DECLARE @CurrentVer BIGINT;
    SELECT @CurrentVer = CAST(RowVer AS BIGINT)
    FROM app.FileAttachment WITH (UPDLOCK, HOLDLOCK)
    WHERE FileAttachmentId = @FileAttachmentId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;
    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Attachment was modified by someone else', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT f.FileAttachmentId, l.BoardCardId, f.ProjectId, f.FileName, f.ContentType,
                f.SizeBytes, f.Sha256, f.StorageLocation
         FROM app.FileAttachment f
         JOIN app.BoardCardFile l ON l.FileAttachmentId = f.FileAttachmentId
         WHERE f.FileAttachmentId = @FileAttachmentId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.FileAttachment SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE FileAttachmentId = @FileAttachmentId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Attachment was modified by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, @FileProjectId, N'Delete', N'app.FileAttachment', CAST(@FileAttachmentId AS NVARCHAR(64)), @DisplayName, @Before);

    COMMIT;
END;
GO
