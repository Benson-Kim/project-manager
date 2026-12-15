-- usp_BoardCard_RenameFile — rename one attachment of a board card. A file keeps its
-- extension (cut without splitting a surrogate pair when the name is long). @RowVer guards a stale
-- screen (409). Answers the renamed attachment as usp_BoardCard_ListFiles shapes it.
-- Access: Contributor + 'boards:update' (read: Viewer + 'boards:read'). Shaped like usp_DailyActivity_RenameFile (ADR-0026, ADR-0091).
-- THROW 50001 | 50002 | 50003 | 50004.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_BoardCard_RenameFile
    @FileAttachmentId INT,
    @FileName         NVARCHAR(255),
    @RowVer           BIGINT,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @FileName = NULLIF(LTRIM(RTRIM(@FileName)), N'');
    IF @FileName IS NULL
        THROW 50004, N'VALIDATION:An attachment needs a name', 1;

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

    DECLARE @CurrentVer BIGINT, @OldName NVARCHAR(255), @IsFile BIT;
    SELECT @CurrentVer = CAST(RowVer AS BIGINT),
           @OldName = FileName,
           @IsFile = CASE WHEN Sha256 IS NULL THEN 0 ELSE 1 END
    FROM app.FileAttachment WITH (UPDLOCK, HOLDLOCK)
    WHERE FileAttachmentId = @FileAttachmentId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;
    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Attachment was modified by someone else', 1;

    DECLARE @Dot INT = CHARINDEX(N'.', REVERSE(@OldName));
    DECLARE @Ext NVARCHAR(255) = CASE WHEN @IsFile = 1 AND @Dot > 1 THEN RIGHT(@OldName, @Dot) END;
    IF @Ext IS NOT NULL AND RIGHT(@FileName, LEN(@Ext)) <> @Ext
    BEGIN
        DECLARE @MaxUnits INT = 255 - (DATALENGTH(@Ext) / 2);
        DECLARE @StemBytes VARBINARY(510) = SUBSTRING(CAST(@FileName AS VARBINARY(510)), 1, @MaxUnits * 2);
        DECLARE @StemByteLen INT = DATALENGTH(@StemBytes);
        IF @StemByteLen >= 2 AND CAST(SUBSTRING(@StemBytes, @StemByteLen, 1) AS TINYINT) BETWEEN 216 AND 219
            SET @StemBytes = SUBSTRING(@StemBytes, 1, @StemByteLen - 2);
        SET @FileName = CAST(@StemBytes AS NVARCHAR(255)) + @Ext;
    END;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT FileAttachmentId, FileName FROM app.FileAttachment
         WHERE FileAttachmentId = @FileAttachmentId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.FileAttachment SET
        FileName     = @FileName,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE FileAttachmentId = @FileAttachmentId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Attachment was modified by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @FileProjectId, N'Update', N'app.FileAttachment', CAST(@FileAttachmentId AS NVARCHAR(64)),
            NULLIF(LEFT(@FileName, 255), N''), @Before,
            (SELECT FileAttachmentId, FileName FROM app.FileAttachment
             WHERE FileAttachmentId = @FileAttachmentId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT f.FileAttachmentId,
           f.FileName,
           f.ContentType,
           f.SizeBytes,
           f.StorageLocation,
           f.CreatedAtUtc,
           u.DisplayName AS CreatedByName,
           CAST(f.RowVer AS BIGINT) AS RowVer
    FROM app.FileAttachment f
    LEFT JOIN auth.[User] u ON u.UserId = f.CreatedBy
    WHERE f.FileAttachmentId = @FileAttachmentId;
END;
GO
