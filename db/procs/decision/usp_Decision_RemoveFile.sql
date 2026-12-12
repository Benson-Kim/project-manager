-- usp_Decision_RemoveFile — soft-delete one attachment of a decision (the bytes stay
-- until the purge, so the recycle bin can bring it back). @RowVer guards a stale screen (409).
-- Access: Contributor + 'decisions:update' (read: Viewer + 'decisions:read'). Shaped like usp_DailyActivity_RemoveFile (ADR-0026, ADR-0091).
-- Lock order: the owner row, then the attachment row. THROW 50001 | 50002 | 50003.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Decision_RemoveFile
    @FileAttachmentId INT,
    @RowVer           BIGINT,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @DecisionId INT, @FileProjectId INT, @DisplayName NVARCHAR(255);
    SELECT @DecisionId = l.DecisionId,
           @FileProjectId = f.ProjectId,
           @DisplayName = NULLIF(LEFT(f.FileName, 255), N'')
    FROM app.DecisionFile l
    JOIN app.FileAttachment f ON f.FileAttachmentId = l.FileAttachmentId
    WHERE l.FileAttachmentId = @FileAttachmentId AND f.IsDeleted = 0;
    IF @DecisionId IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;

    DECLARE @LockedOwner INT;
    SELECT @LockedOwner = DecisionId
    FROM app.Decision WITH (UPDLOCK, HOLDLOCK)
    WHERE DecisionId = @DecisionId AND IsDeleted = 0;
    IF @LockedOwner IS NULL
        THROW 50001, N'NOT_FOUND:Decision not found', 1;

    EXEC dbo.usp_Decision_AssertAccess
         @DecisionId = @DecisionId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'decisions:update';

    DECLARE @CurrentVer BIGINT;
    SELECT @CurrentVer = CAST(RowVer AS BIGINT)
    FROM app.FileAttachment WITH (UPDLOCK, HOLDLOCK)
    WHERE FileAttachmentId = @FileAttachmentId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Attachment not found', 1;
    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Attachment was modified by someone else', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT f.FileAttachmentId, l.DecisionId, f.ProjectId, f.FileName, f.ContentType,
                f.SizeBytes, f.Sha256, f.StorageLocation
         FROM app.FileAttachment f
         JOIN app.DecisionFile l ON l.FileAttachmentId = f.FileAttachmentId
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
