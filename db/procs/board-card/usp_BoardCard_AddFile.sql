-- usp_BoardCard_AddFile — attach an uploaded file OR a location reference to a board card. Inserts
-- app.FileAttachment + its app.BoardCardFile link and audits in-transaction; returns the new attachment as
-- usp_BoardCard_ListFiles shapes it.
-- Access: Contributor + 'boards:update' (read: Viewer + 'boards:read'). Shaped like usp_DailyActivity_AddFile (ADR-0026, ADR-0091).
--   * Exactly one kind (50004): a file (@ContentType, @SizeBytes, @Sha256, @StoragePath; the bytes
--     are already stored by the upload handler) or @StorageLocation. @IsInline is kept for the
--     shared caller and must stay 0: only notes and daily activities hold pictures in their text.
--   * Quota: a file must fit in @QuotaBytes for the owner's project (a card on a board with no
--     project counts against its uploader), counted over live rows under an exclusive app lock on
--     the bucket, so parallel uploads cannot both slip under it: THROW 50006 QUOTA_EXCEEDED.
--   * Lock order: the card's board row (UPDLOCK, HOLDLOCK), as every card write takes it, then the
--     quota lock, then attachment rows. A board moving project waits on the same row.
-- THROW 50001 NOT_FOUND | 50003 FORBIDDEN_ROW | 50004 VALIDATION | 50006 QUOTA_EXCEEDED.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_BoardCard_AddFile
    @BoardCardId     INT,
    @FileName        NVARCHAR(255),
    @ContentType     VARCHAR(100)  = NULL,
    @SizeBytes       BIGINT        = NULL,
    @Sha256          CHAR(64)      = NULL,
    @StoragePath     VARCHAR(80)   = NULL,
    @StorageLocation NVARCHAR(500) = NULL,
    @QuotaBytes      BIGINT        = NULL,
    @ActorUserId     INT,
    @IsInline        BIT           = 0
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

    SET @FileName = NULLIF(LTRIM(RTRIM(@FileName)), N'');
    SET @StorageLocation = NULLIF(LTRIM(RTRIM(@StorageLocation)), N'');
    IF @FileName IS NULL
        THROW 50004, N'VALIDATION:An attachment needs a name', 1;
    DECLARE @IsFile BIT = CASE WHEN @Sha256 IS NOT NULL OR @StoragePath IS NOT NULL
                                    OR @SizeBytes IS NOT NULL OR @ContentType IS NOT NULL
                               THEN 1 ELSE 0 END;
    IF (@IsFile = 1 AND (@StorageLocation IS NOT NULL OR @Sha256 IS NULL OR @StoragePath IS NULL
                         OR @SizeBytes IS NULL OR @ContentType IS NULL))
       OR (@IsFile = 0 AND @StorageLocation IS NULL)
        THROW 50004, N'VALIDATION:An attachment is either a file or a location', 1;
    IF ISNULL(@IsInline, 0) = 1
        THROW 50004, N'VALIDATION:Only a note or a daily activity holds pictures in its text', 1;

    IF @IsFile = 1
    BEGIN
        IF @SizeBytes <= 0
            THROW 50004, N'VALIDATION:File size must be positive', 1;
        IF @QuotaBytes IS NULL OR @QuotaBytes <= 0
            THROW 50004, N'VALIDATION:A positive attachment quota is required', 1;

        DECLARE @Bucket NVARCHAR(64) =
            CASE WHEN @ProjectId IS NOT NULL
                 THEN N'file-quota:' + CAST(@ProjectId AS NVARCHAR(12))
                 ELSE N'file-quota:user:' + CAST(@ActorUserId AS NVARCHAR(12))
            END;
        DECLARE @Lock INT;
        EXEC @Lock = sp_getapplock @Resource = @Bucket, @LockMode = 'Exclusive',
                                   @LockOwner = 'Transaction', @LockTimeout = 15000;
        IF @Lock < 0
            THROW 50999, N'INTERNAL:The attachment quota is busy', 1;

        DECLARE @Used BIGINT =
            ISNULL((SELECT SUM(SizeBytes) FROM app.FileAttachment
                    WHERE IsDeleted = 0
                      AND ((@ProjectId IS NOT NULL AND ProjectId = @ProjectId)
                           OR (@ProjectId IS NULL AND ProjectId IS NULL AND CreatedBy = @ActorUserId))), 0);
        IF @Used + @SizeBytes > @QuotaBytes
            THROW 50006, N'QUOTA_EXCEEDED:The project has no room for this file', 1;
    END;

    INSERT INTO app.FileAttachment
        (ProjectId, FileName, ContentType, SizeBytes, Sha256, StoragePath, StorageLocation, CreatedBy)
    VALUES
        (@ProjectId, @FileName, @ContentType, @SizeBytes, @Sha256, @StoragePath, @StorageLocation, @ActorUserId);

    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO app.BoardCardFile (BoardCardId, FileAttachmentId)
    VALUES (@BoardCardId, @Id);

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Create', N'app.FileAttachment', CAST(@Id AS NVARCHAR(64)),
            NULLIF(LEFT(@FileName, 255), N''),
            (SELECT f.FileAttachmentId, l.BoardCardId, f.ProjectId, f.FileName, f.ContentType,
                    f.SizeBytes, f.Sha256, f.StorageLocation
             FROM app.FileAttachment f
             JOIN app.BoardCardFile l ON l.FileAttachmentId = f.FileAttachmentId
             WHERE f.FileAttachmentId = @Id
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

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
    WHERE f.FileAttachmentId = @Id;
END;
GO
