-- usp_KeyDeliverable_AddFile — attach an uploaded file OR a location reference to a work-breakdown item. Inserts
-- app.FileAttachment + its app.KeyDeliverableFile link and audits in-transaction; returns the new attachment as
-- usp_KeyDeliverable_ListFiles shapes it.
-- Access: Manager + 'key-deliverables:update' (read: Viewer + 'key-deliverables:read'). Shaped like usp_DailyActivity_AddFile (ADR-0026, ADR-0091).
--   * Exactly one kind (50004): a file (@ContentType, @SizeBytes, @Sha256, @StoragePath; the bytes
--     are already stored by the upload handler) or @StorageLocation. @IsInline is kept for the
--     shared caller and must stay 0: only notes and daily activities hold pictures in their text.
--   * Quota: a file must fit in @QuotaBytes for the owner's project, counted over live rows under an exclusive app lock on
--     the bucket, so parallel uploads cannot both slip under it: THROW 50006 QUOTA_EXCEEDED.
--   * Lock order: the owner row (UPDLOCK, HOLDLOCK), then the quota lock, then attachment rows.
-- THROW 50001 NOT_FOUND | 50003 FORBIDDEN_ROW | 50004 VALIDATION | 50006 QUOTA_EXCEEDED.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_KeyDeliverable_AddFile
    @KeyDeliverableId INT,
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
    SELECT @LockedOwner = KeyDeliverableId
    FROM app.KeyDeliverable WITH (UPDLOCK, HOLDLOCK)
    WHERE KeyDeliverableId = @KeyDeliverableId AND IsDeleted = 0;
    IF @LockedOwner IS NULL
        THROW 50001, N'NOT_FOUND:Deliverable not found', 1;

    DECLARE @ProjectId INT = (SELECT ProjectId FROM app.KeyDeliverable WHERE KeyDeliverableId = @KeyDeliverableId);

    EXEC dbo.usp_KeyDeliverable_AssertAccess
         @KeyDeliverableId = @KeyDeliverableId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'key-deliverables:update';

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

    INSERT INTO app.KeyDeliverableFile (KeyDeliverableId, FileAttachmentId)
    VALUES (@KeyDeliverableId, @Id);

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Create', N'app.FileAttachment', CAST(@Id AS NVARCHAR(64)),
            NULLIF(LEFT(@FileName, 255), N''),
            (SELECT f.FileAttachmentId, l.KeyDeliverableId, f.ProjectId, f.FileName, f.ContentType,
                    f.SizeBytes, f.Sha256, f.StorageLocation
             FROM app.FileAttachment f
             JOIN app.KeyDeliverableFile l ON l.FileAttachmentId = f.FileAttachmentId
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
