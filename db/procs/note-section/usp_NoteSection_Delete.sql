-- usp_NoteSection_Delete — soft-delete a tab and every page in it (ADR-0053); RowVer-guarded
-- (CONFLICT 50002 when stale); audits in-transaction, under the note's row lock. A note's only
-- tab is refused (VALIDATION 50004): deleting it would leave a note with tabs and no tab;
-- usp_NoteSection_Ungroup removes the tabs and keeps the pages.
-- Access: Manager on the note's project, or a per-person grant (notes:delete, ADR-0024).
-- Entity app.NoteSection (tabs of pages). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NoteSection_Delete
    @NoteSectionId INT,
    @RowVer        BIGINT,
    @ActorUserId   INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @NoteId INT =
        (SELECT NoteId FROM app.NoteSection WHERE NoteSectionId = @NoteSectionId AND IsDeleted = 0);
    IF @NoteId IS NULL
        THROW 50001, N'NOT_FOUND:NoteSection not found', 1;

    DECLARE @Locked INT;
    SELECT @Locked = NoteId FROM app.Note WITH (UPDLOCK, HOLDLOCK)
    WHERE NoteId = @NoteId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Note not found', 1;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10), @SectionTitle NVARCHAR(255);
    SELECT @RowProjectId = n.ProjectId, @VisibilityScope = n.VisibilityScope, @SectionTitle = s.[Title]
    FROM app.NoteSection AS s
    JOIN app.Note AS n ON n.NoteId = s.NoteId AND n.IsDeleted = 0
    WHERE s.NoteSectionId = @NoteSectionId AND s.IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:NoteSection not found', 1;

    IF @RowProjectId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:NoteSection not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @VisibilityScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:NoteSection not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'notes:delete', @AllowProjectless = 1;

    IF NOT EXISTS (SELECT 1 FROM app.NoteSection
                   WHERE NoteId = @NoteId AND IsDeleted = 0 AND NoteSectionId <> @NoteSectionId)
        THROW 50004, N'VALIDATION:A note keeps at least one tab', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT s.NoteSectionId, s.[NoteId], s.[Title], s.[SortOrder],
                (SELECT t.NoteTabId, t.[Title], t.[Content], t.[SortOrder] FROM app.NoteTab AS t
                 WHERE t.NoteSectionId = s.NoteSectionId AND t.IsDeleted = 0
                 ORDER BY t.[SortOrder] FOR JSON PATH) AS Pages
         FROM app.NoteSection AS s WHERE s.NoteSectionId = @NoteSectionId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.NoteSection SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE NoteSectionId = @NoteSectionId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:NoteSection was modified by someone else', 1;

    UPDATE r SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    FROM app.NotePageCommentReply AS r
    JOIN app.NotePageComment AS c ON c.NotePageCommentId = r.NotePageCommentId
    JOIN app.NoteTab AS t ON t.NoteTabId = c.NoteTabId
    WHERE t.NoteSectionId = @NoteSectionId AND r.IsDeleted = 0;

    UPDATE c SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    FROM app.NotePageComment AS c
    JOIN app.NoteTab AS t ON t.NoteTabId = c.NoteTabId
    WHERE t.NoteSectionId = @NoteSectionId AND c.IsDeleted = 0;

    UPDATE app.NoteTab SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE NoteSectionId = @NoteSectionId AND IsDeleted = 0;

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
    VALUES (@ActorUserId, N'Delete', N'app.NoteSection', CAST(@NoteSectionId AS NVARCHAR(64)), @RowProjectId, @SectionTitle, @Before);

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'note', @EntityId = @NoteId;

    COMMIT;
END;
GO
