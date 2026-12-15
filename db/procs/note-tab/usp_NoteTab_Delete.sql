-- usp_NoteTab_Delete — soft-delete one page, with rowversion concurrency + in-transaction audit.
-- The last page of a tab is refused (VALIDATION 50004, under the note's lock): a tab keeps at
-- least one page (ADR-0053); delete the tab instead.
-- Access: Manager on the notebook's project, or a per-person grant (notes:delete, ADR-0024).
-- Entity app.NoteTab (titled pages per checklist rows 17-20). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NoteTab_Delete
    @NoteTabId   INT,
    @RowVer      BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @NoteId INT =
        (SELECT NoteId FROM app.NoteTab WHERE NoteTabId = @NoteTabId AND IsDeleted = 0);
    IF @NoteId IS NULL
        THROW 50001, N'NOT_FOUND:NoteTab not found', 1;

    DECLARE @Locked INT;
    SELECT @Locked = NoteId FROM app.Note WITH (UPDLOCK, HOLDLOCK)
    WHERE NoteId = @NoteId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Note not found', 1;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10), @TabTitle NVARCHAR(255);
    SELECT @RowProjectId = n.ProjectId, @VisibilityScope = n.VisibilityScope, @TabTitle = t.[Title]
    FROM app.NoteTab AS t
    JOIN app.Note AS n ON n.NoteId = t.NoteId AND n.IsDeleted = 0
    WHERE t.NoteTabId = @NoteTabId AND t.IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:NoteTab not found', 1;

    IF @RowProjectId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:NoteTab not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @VisibilityScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:NoteTab not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'notes:delete', @AllowProjectless = 1;

    DECLARE @Section INT = (SELECT NoteSectionId FROM app.NoteTab WHERE NoteTabId = @NoteTabId);
    IF @Section IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.NoteTab
                       WHERE NoteSectionId = @Section AND IsDeleted = 0 AND NoteTabId <> @NoteTabId)
        THROW 50004, N'VALIDATION:A tab keeps at least one page', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT NoteTabId, [NoteId], NoteSectionId, [Title], [Content], [SortOrder]
         FROM app.NoteTab WHERE NoteTabId = @NoteTabId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.NoteTab SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE NoteTabId = @NoteTabId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.NoteTab WHERE NoteTabId = @NoteTabId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:NoteTab not found', 1;
        THROW 50002, N'CONFLICT:NoteTab was modified by someone else', 1;
    END

    UPDATE r SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    FROM app.NotePageCommentReply AS r
    JOIN app.NotePageComment AS c ON c.NotePageCommentId = r.NotePageCommentId
    WHERE c.NoteTabId = @NoteTabId AND r.IsDeleted = 0;

    UPDATE app.NotePageComment SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE NoteTabId = @NoteTabId AND IsDeleted = 0;

    -- Prune orphaned inline note images no longer referenced in any remaining live page.
    DECLARE @Unshown TABLE (FileAttachmentId INT PRIMARY KEY);
    UPDATE f SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    OUTPUT inserted.FileAttachmentId INTO @Unshown
    FROM app.FileAttachment f
    JOIN app.NoteFile l ON l.FileAttachmentId = f.FileAttachmentId
    WHERE l.NoteId = @NoteId AND l.IsInline = 1 AND f.IsDeleted = 0
      AND NOT EXISTS (
          SELECT 1
          FROM app.NoteTab nt
          WHERE nt.NoteId = @NoteId AND nt.IsDeleted = 0
            AND (CHARINDEX(N'/api/files/' + CAST(f.FileAttachmentId AS NVARCHAR(12)) + N'?owner=note',
                           ISNULL(nt.[Content], N'')) > 0
                 OR CHARINDEX(N'/api/files/' + CAST(f.FileAttachmentId AS NVARCHAR(12)) + N'?owner=note',
                              ISNULL(nt.LayoutJson, N'')) > 0)
      );

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson)
    SELECT @ActorUserId, N'Delete', N'app.FileAttachment', CAST(r.FileAttachmentId AS NVARCHAR(64)),
           @RowProjectId,
           (SELECT f.FileName FROM app.FileAttachment f WHERE f.FileAttachmentId = r.FileAttachmentId),
           (SELECT f.FileAttachmentId, @NoteId AS NoteId, f.ProjectId, f.FileName,
                   f.ContentType, f.SizeBytes, f.Sha256, CAST(1 AS BIT) AS IsInline
            FROM app.FileAttachment f WHERE f.FileAttachmentId = r.FileAttachmentId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM @Unshown r;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.NoteTab', CAST(@NoteTabId AS NVARCHAR(64)), @RowProjectId, @TabTitle, @Before);

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'note-tab', @EntityId = @NoteTabId;

    COMMIT;
END;
GO
