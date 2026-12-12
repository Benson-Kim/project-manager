-- usp_NotePageComment_Create — raise a review comment on a page, optionally quoting the text it
-- was raised on (ADR-0084). Audits in-transaction; returns the row.
-- Access: Contributor on the page's project, or a per-person grant (notes:update, ADR-0024):
-- reviewing is editing the notebook, not creating one.
-- VALIDATION 50004: a blank body.
-- Entity app.NotePageComment (review comments on a page). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NotePageComment_Create
    @NoteTabId   INT,
    @Body        NVARCHAR(2000) = NULL,
    @QuoteText   NVARCHAR(400)  = NULL,
    @StatusKey   NVARCHAR(24)   = N'open',
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Body = NULLIF(TRIM(@Body), N'');
    IF @Body IS NULL
        THROW 50004, N'VALIDATION:Comment is required', 1;
    SET @QuoteText = NULLIF(TRIM(@QuoteText), N'');
    IF @StatusKey NOT IN (N'open', N'approved', N'needs-revision', N'resolved')
        THROW 50004, N'VALIDATION:Unknown comment status', 1;

    BEGIN TRAN;

    DECLARE @NoteId INT =
        (SELECT NoteId FROM app.NoteTab WHERE NoteTabId = @NoteTabId AND IsDeleted = 0);
    IF @NoteId IS NULL
        THROW 50001, N'NOT_FOUND:NoteTab not found', 1;

    DECLARE @Locked INT;
    SELECT @Locked = NoteId FROM app.Note WITH (UPDLOCK, HOLDLOCK)
    WHERE NoteId = @NoteId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:NoteTab not found', 1;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10), @Found BIT = 0;
    SELECT @RowProjectId = n.ProjectId, @VisibilityScope = n.VisibilityScope, @Found = 1
    FROM app.NoteTab AS t
    JOIN app.Note AS n ON n.NoteId = t.NoteId AND n.IsDeleted = 0
    WHERE t.NoteTabId = @NoteTabId AND t.IsDeleted = 0;
    IF @Found = 0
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
         @MinLevel = N'Contributor', @Permission = N'notes:update', @AllowProjectless = 1;

    INSERT INTO app.NotePageComment (NoteTabId, Body, QuoteText, StatusKey, CreatedBy)
    VALUES (@NoteTabId, @Body, @QuoteText, @StatusKey, @ActorUserId);

    DECLARE @NotePageCommentId INT = CAST(SCOPE_IDENTITY() AS INT);

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.NotePageComment', CAST(@NotePageCommentId AS NVARCHAR(64)), @RowProjectId, LEFT(@Body, 255), NULL,
            (SELECT NotePageCommentId, NoteTabId, Body, QuoteText, StatusKey
             FROM app.NotePageComment WHERE NotePageCommentId = @NotePageCommentId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT c.NotePageCommentId, c.NoteTabId, c.Body, c.QuoteText, c.StatusKey, c.CreatedAtUtc,
           u.DisplayName AS CreatedByName, CAST(c.RowVer AS BIGINT) AS RowVer,
           CAST(NULL AS NVARCHAR(MAX)) AS RepliesJson
    FROM app.NotePageComment AS c
    LEFT JOIN auth.[User] AS u ON u.UserId = c.CreatedBy
    WHERE c.NotePageCommentId = @NotePageCommentId;
END;
GO
