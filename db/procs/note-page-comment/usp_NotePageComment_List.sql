-- usp_NotePageComment_List — every live review comment on the pages of one notebook, with its
-- replies as JSON (ADR-0084). The workspace reads them once and filters in the drawer, so moving
-- between pages costs no round trip.
-- Read-only: no audit row.
-- Access: Reader on the note's project, or a per-person grant (notes:read, ADR-0024).
-- Entity app.NotePageComment (review comments on a page). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NotePageComment_List
    @NoteId      INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10), @Found BIT = 0;
    SELECT @RowProjectId = ProjectId, @VisibilityScope = VisibilityScope, @Found = 1
    FROM app.Note WHERE NoteId = @NoteId AND IsDeleted = 0;
    IF @Found = 0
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
         @MinLevel = N'Viewer', @Permission = N'notes:read', @AllowProjectless = 1;

    SELECT recent.NotePageCommentId,
           recent.NoteTabId,
           recent.Body,
           recent.QuoteText,
           recent.StatusKey,
           recent.CreatedAtUtc,
           recent.CreatedByName,
           recent.RowVer,
           recent.RepliesJson
    FROM (
        SELECT TOP (500)
               c.NotePageCommentId,
               c.NoteTabId,
               c.Body,
               c.QuoteText,
               c.StatusKey,
               c.CreatedAtUtc,
               u.DisplayName AS CreatedByName,
               CAST(c.RowVer AS BIGINT) AS RowVer,
               (SELECT r.NotePageCommentReplyId, r.Body, r.CreatedAtUtc,
                       ru.DisplayName AS CreatedByName
                FROM app.NotePageCommentReply AS r
                LEFT JOIN auth.[User] AS ru ON ru.UserId = r.CreatedBy
                WHERE r.NotePageCommentId = c.NotePageCommentId AND r.IsDeleted = 0
                ORDER BY r.NotePageCommentReplyId
                FOR JSON PATH) AS RepliesJson
        FROM app.NotePageComment AS c
        JOIN app.NoteTab AS t ON t.NoteTabId = c.NoteTabId AND t.IsDeleted = 0
        LEFT JOIN auth.[User] AS u ON u.UserId = c.CreatedBy
        WHERE t.NoteId = @NoteId AND c.IsDeleted = 0
        ORDER BY c.NotePageCommentId DESC
    ) AS recent
    ORDER BY recent.NotePageCommentId ASC;
END;
GO
