-- usp_DailyActivity_RenameFile — rename one attachment of a daily activity (ADR-0026) with rowversion
-- concurrency (50002 CONFLICT) and an in-transaction audit; returns the row as ListFiles shapes it.
-- An uploaded file keeps its extension: a new name without it gets it back, so the download still
-- opens in the right program. A location row takes the name as typed.
-- Access: Contributor + 'daily-activities:update' (an attachment edits the record; ADR-0021/0024).
-- THROW 50001 NOT_FOUND | 50002 CONFLICT | 50003 FORBIDDEN_ROW | 50004 VALIDATION (blank name).
-- Entities app.FileAttachment, app.DailyActivityFile. Module: file-storage (F1).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivity_RenameFile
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

    DECLARE @DailyActivityId INT, @ProjectId INT;
    SELECT @DailyActivityId = l.DailyActivityId, @ProjectId = f.ProjectId
    FROM app.DailyActivityFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    WHERE l.FileAttachmentId = @FileAttachmentId AND f.IsDeleted = 0;
    IF @DailyActivityId IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;

    DECLARE @LockedActivity INT;
    SELECT @LockedActivity = DailyActivityId
    FROM app.DailyActivity WITH (UPDLOCK, HOLDLOCK)
    WHERE DailyActivityId = @DailyActivityId AND IsDeleted = 0;
    IF @LockedActivity IS NULL
        THROW 50001, N'NOT_FOUND:DailyActivity not found', 1;

    EXEC dbo.usp_DailyActivity_AssertAccess
         @DailyActivityId = @DailyActivityId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'daily-activities:update';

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

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Update', N'app.FileAttachment', CAST(@FileAttachmentId AS NVARCHAR(64)),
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
