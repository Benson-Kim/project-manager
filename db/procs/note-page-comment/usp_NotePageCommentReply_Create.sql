-- usp_NotePageCommentReply_Create — reply under a review comment (ADR-0084). Audits
-- in-transaction; returns the row.
-- Access: Contributor on the page's project, or a per-person grant (notes:update, ADR-0024).
-- VALIDATION 50004: a blank body.
-- Entity app.NotePageCommentReply (replies under a review comment). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NotePageCommentReply_Create
    @NotePageCommentId INT,
    @Body              NVARCHAR(2000) = NULL,
    @ActorUserId       INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Body = NULLIF(TRIM(@Body), N'');
    IF @Body IS NULL
        THROW 50004, N'VALIDATION:Reply is required', 1;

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

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10), @Found BIT = 0;
    SELECT @RowProjectId = n.ProjectId, @VisibilityScope = n.VisibilityScope, @Found = 1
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

    INSERT INTO app.NotePageCommentReply (NotePageCommentId, Body, CreatedBy)
    VALUES (@NotePageCommentId, @Body, @ActorUserId);

    DECLARE @ReplyId INT = CAST(SCOPE_IDENTITY() AS INT);

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.NotePageCommentReply', CAST(@ReplyId AS NVARCHAR(64)), @RowProjectId, LEFT(@Body, 255), NULL,
            (SELECT NotePageCommentReplyId, NotePageCommentId, Body
             FROM app.NotePageCommentReply WHERE NotePageCommentReplyId = @ReplyId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT r.NotePageCommentReplyId, r.NotePageCommentId, r.Body, r.CreatedAtUtc,
           u.DisplayName AS CreatedByName, CAST(r.RowVer AS BIGINT) AS RowVer
    FROM app.NotePageCommentReply AS r
    LEFT JOIN auth.[User] AS u ON u.UserId = r.CreatedBy
    WHERE r.NotePageCommentReplyId = @ReplyId;
END;
GO
