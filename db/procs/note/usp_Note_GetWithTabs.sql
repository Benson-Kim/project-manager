-- usp_Note_GetWithTabs — the notebook workspace (ADR-0035): one row, the notebook's columns plus
-- TabsJson, its live pages in SortOrder, and SectionsJson, its tabs in SortOrder (ADR-0053); each
-- FOR JSON PATH, INCLUDE_NULL_VALUES, NULL when empty.
-- Access: Viewer on the notebook's project (FORBIDDEN_ROW 50003); THROW 50001 when absent.
-- Entity app.Note (source: tblNotes). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Note_GetWithTabs
    @NoteId      INT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @RowProjectId INT, @VisibilityScope VARCHAR(10);
    SELECT @RowProjectId = ProjectId, @VisibilityScope = VisibilityScope FROM app.Note WHERE NoteId = @NoteId AND IsDeleted = 0;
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
         @MinLevel = N'Viewer', @Permission = N'notes:read', @AllowProjectless = 1;

    SELECT n.NoteId,
           n.[ProjectId],
           n.NotebookId,
           n.[Title],
           n.OwnerName,
           n.OwnerPersonId,
           n.StatusKey,
           n.TargetDate,
           n.TagsJson,
           n.VisibilityScope,
           n.CreatedAtUtc,
           n.UpdatedAtUtc,
           CAST(n.RowVer AS BIGINT) AS RowVer,
           (SELECT t.NoteTabId,
                   t.[NoteId],
                   t.NoteSectionId,
                   n.[ProjectId] AS ProjectId,
                   t.[Title],
                   t.[Content],
                   t.LayoutJson,
                   t.StatusKey,
                   t.[SortOrder],
                   t.CreatedAtUtc,
                   t.UpdatedAtUtc,
                   CAST(t.RowVer AS BIGINT) AS RowVer
            FROM app.NoteTab AS t
            WHERE t.NoteId = n.NoteId AND t.IsDeleted = 0
            ORDER BY t.[SortOrder], t.NoteTabId
            FOR JSON PATH, INCLUDE_NULL_VALUES) AS TabsJson,
           (SELECT s.NoteSectionId,
                   s.[NoteId],
                   s.[Title],
                   s.PageNumberStyle,
                   s.[SortOrder],
                   CAST(s.RowVer AS BIGINT) AS RowVer
            FROM app.NoteSection AS s
            WHERE s.NoteId = n.NoteId AND s.IsDeleted = 0
            ORDER BY s.[SortOrder], s.NoteSectionId
            FOR JSON PATH, INCLUDE_NULL_VALUES) AS SectionsJson
    FROM app.Note AS n
    WHERE n.NoteId = @NoteId AND n.IsDeleted = 0;
END;
GO
