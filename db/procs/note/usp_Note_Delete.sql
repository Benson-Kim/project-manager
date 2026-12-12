-- usp_Note_Delete — soft-delete a notebook, its live pages and its tabs (ADR-0053), with
-- rowversion concurrency + in-transaction audit (ADR-0035).
-- Access: Manager on the notebook's project, or a per-person grant (notes:delete, ADR-0024).
-- Entity app.Note (source: tblNotes). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Note_Delete
    @NoteId      INT,
    @RowVer      BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10), @NoteTitle NVARCHAR(255);
    SELECT @RowProjectId = ProjectId, @VisibilityScope = VisibilityScope, @NoteTitle = [Title] FROM app.Note WITH (UPDLOCK, HOLDLOCK) WHERE NoteId = @NoteId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Note not found', 1;

    IF @RowProjectId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Note not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @VisibilityScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:Note not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'notes:delete', @AllowProjectless = 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT NoteId, [ProjectId], [Title]
         FROM app.Note WHERE NoteId = @NoteId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.Note SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE NoteId = @NoteId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Note WHERE NoteId = @NoteId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Note not found', 1;
        THROW 50002, N'CONFLICT:Note was modified by someone else', 1;
    END

    UPDATE r SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    FROM app.NotePageCommentReply AS r
    JOIN app.NotePageComment AS c ON c.NotePageCommentId = r.NotePageCommentId
    JOIN app.NoteTab AS t ON t.NoteTabId = c.NoteTabId
    WHERE t.NoteId = @NoteId AND r.IsDeleted = 0;

    UPDATE c SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    FROM app.NotePageComment AS c
    JOIN app.NoteTab AS t ON t.NoteTabId = c.NoteTabId
    WHERE t.NoteId = @NoteId AND c.IsDeleted = 0;

    UPDATE app.NoteTab SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE NoteId = @NoteId AND IsDeleted = 0;

    UPDATE app.NoteSection SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE NoteId = @NoteId AND IsDeleted = 0;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.Note', CAST(@NoteId AS NVARCHAR(64)), @RowProjectId, @NoteTitle, @Before);

    -- Its attachments go with it (ADR-0026 §2), each audited; the bytes stay for the sweep's grace period.
    DECLARE @Removed TABLE (FileAttachmentId INT PRIMARY KEY);
    UPDATE f SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    OUTPUT inserted.FileAttachmentId INTO @Removed
    FROM app.FileAttachment f
    JOIN app.NoteFile l ON l.FileAttachmentId = f.FileAttachmentId
    WHERE l.NoteId = @NoteId AND f.IsDeleted = 0;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson)
    SELECT @ActorUserId, N'Delete', N'app.FileAttachment', CAST(r.FileAttachmentId AS NVARCHAR(64)),
           f.ProjectId, f.FileName,
           (SELECT f.FileAttachmentId, @NoteId AS NoteId, f.ProjectId, f.FileName,
                   f.ContentType, f.SizeBytes, f.Sha256, f.StorageLocation
            FROM app.FileAttachment f WHERE f.FileAttachmentId = r.FileAttachmentId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM @Removed r
    JOIN app.FileAttachment f ON f.FileAttachmentId = r.FileAttachmentId;

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'note', @EntityId = @NoteId;

    COMMIT;
END;
GO
