-- usp_Whiteboard_RenameFile — rename one picture of a whiteboard, with rowversion concurrency and an
-- audit in the same transaction. It keeps its extension.
-- Access: Contributor + whiteboard:update.
-- THROW 50001 NOT_FOUND | 50002 CONFLICT | 50003 FORBIDDEN_ROW | 50004 VALIDATION (blank name).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Whiteboard_RenameFile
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

    DECLARE @WhiteboardId INT;
    SELECT @WhiteboardId = l.WhiteboardId
    FROM app.WhiteboardFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    WHERE l.FileAttachmentId = @FileAttachmentId AND f.IsDeleted = 0;
    IF @WhiteboardId IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;

    DECLARE @LockedWhiteboard INT, @ProjectId INT;
    SELECT @LockedWhiteboard = WhiteboardId, @ProjectId = ProjectId
    FROM app.Whiteboard WITH (UPDLOCK, HOLDLOCK)
    WHERE WhiteboardId = @WhiteboardId AND IsDeleted = 0;
    IF @LockedWhiteboard IS NULL
        THROW 50001, N'NOT_FOUND:Whiteboard not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'whiteboard:update', @AllowProjectless = 1;

    DECLARE @CurrentVer BIGINT, @OldName NVARCHAR(255), @FileProjectId INT, @IsFile BIT;
    SELECT @CurrentVer = CAST(RowVer AS BIGINT),
           @OldName = FileName,
           @FileProjectId = ProjectId,
           @IsFile = CASE WHEN Sha256 IS NULL THEN 0 ELSE 1 END
    FROM app.FileAttachment WITH (UPDLOCK, HOLDLOCK)
    WHERE FileAttachmentId = @FileAttachmentId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;
    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Attachment was modified by someone else', 1;

    -- The old extension, e.g. N'.pdf' (NULL when the old name has none).
    DECLARE @Dot INT = CHARINDEX(N'.', REVERSE(@OldName));
    DECLARE @Ext NVARCHAR(255) = CASE WHEN @IsFile = 1 AND @Dot > 1 THEN RIGHT(@OldName, @Dot) END;
    IF @Ext IS NOT NULL AND RIGHT(@FileName, LEN(@Ext)) <> @Ext
    BEGIN
        DECLARE @MaxUnits INT = 255 - (DATALENGTH(@Ext) / 2);
        DECLARE @StemBytes VARBINARY(510) = SUBSTRING(CAST(@FileName AS VARBINARY(510)), 1, @MaxUnits * 2);
        DECLARE @StemByteLen INT = DATALENGTH(@StemBytes);
        -- UTF-16LE high surrogate U+D800..U+DBFF has high byte 0xD8..0xDB (216..219) at the final even byte offset.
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

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.FileAttachment', CAST(@FileAttachmentId AS NVARCHAR(64)), @FileProjectId, @FileName, @Before,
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
