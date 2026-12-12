-- usp_NotePageComment_SetStatus — move a review comment between Open, Approved, Needs revision
-- and Resolved (ADR-0084); RowVer-guarded (CONFLICT 50002 when stale); audits in-transaction;
-- returns the row.
-- Access: Contributor on the page's project, or a per-person grant (notes:update, ADR-0024).
-- VALIDATION 50004: an unknown status.
-- Entity app.NotePageComment (review comments on a page). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NotePageComment_SetStatus
    @NotePageCommentId INT,
    @StatusKey         NVARCHAR(24),
    @RowVer            BIGINT,
    @ActorUserId       INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @StatusKey NOT IN (N'open', N'approved', N'needs-revision', N'resolved')
        THROW 50004, N'VALIDATION:Unknown comment status', 1;

    BEGIN TRAN;

    DECLARE @NoteId INT;
    SELECT @NoteId = t.NoteId
    FROM app.NotePageComment AS c
    JOIN app.NoteTab AS t ON t.NoteTabId = c.NoteTabId AND t.IsDeleted = 0
    WHERE c.NotePageCommentId = @NotePageCommentId AND c.IsDeleted = 0;
    IF @NoteId IS NULL
        THROW 50001, N'NOT_FOUND:Comment not found', 1;

    DECLARE @Locked INT;
    SELECT @Locked = NoteId FROM app.Note WITH (UPDLOCK, HOLDLOCK)
    WHERE NoteId = @NoteId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Comment not found', 1;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10), @CommentBody NVARCHAR(2000), @Found BIT = 0;
    SELECT @RowProjectId = n.ProjectId, @VisibilityScope = n.VisibilityScope, @CommentBody = c.Body, @Found = 1
    FROM app.NotePageComment AS c
    JOIN app.NoteTab AS t ON t.NoteTabId = c.NoteTabId AND t.IsDeleted = 0
    JOIN app.Note AS n ON n.NoteId = t.NoteId AND n.IsDeleted = 0
    WHERE c.NotePageCommentId = @NotePageCommentId AND c.IsDeleted = 0;
    IF @Found = 0
        THROW 50001, N'NOT_FOUND:Comment not found', 1;

    IF @RowProjectId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Comment not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @VisibilityScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:Comment not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'notes:update', @AllowProjectless = 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT NotePageCommentId, NoteTabId, StatusKey FROM app.NotePageComment
         WHERE NotePageCommentId = @NotePageCommentId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.NotePageComment SET
        StatusKey    = @StatusKey,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE NotePageCommentId = @NotePageCommentId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.NotePageComment
                       WHERE NotePageCommentId = @NotePageCommentId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Comment not found', 1;
        THROW 50002, N'CONFLICT:Comment was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.NotePageComment', CAST(@NotePageCommentId AS NVARCHAR(64)), @RowProjectId, LEFT(@CommentBody, 255), @Before,
            (SELECT NotePageCommentId, NoteTabId, StatusKey FROM app.NotePageComment
             WHERE NotePageCommentId = @NotePageCommentId FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT NotePageCommentId, NoteTabId, StatusKey, CAST(RowVer AS BIGINT) AS RowVer
    FROM app.NotePageComment WHERE NotePageCommentId = @NotePageCommentId;
END;
GO
