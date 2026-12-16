-- usp_Notebook_List — the notebooks of one project, or with @ProjectId NULL every notebook the
-- actor may read, each with its notes as JSON (ADR-0084). This is what the workspace header's
-- switcher tree reads, so it never leaves the actor's own projects: the cross-project call
-- resolves a level per row the way usp_Note_List does, and the project-less shared space counts.
-- The notes that sit on no shelf are read with usp_Note_List (@WithoutNotebook = 1), so the tree
-- can show them as one group without a second shape here.
-- Each note carries its own details, so renaming one from the tree sends them back unchanged.
-- Read-only: no audit row.
-- Entity app.Notebook (the level above a note). Module: notes (#14).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Notebook_List
    @ActorUserId INT,
    @ProjectId   INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    IF @ProjectId IS NOT NULL
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Viewer', @Permission = N'notes:read';

    SELECT TOP (500)
           nb.NotebookId,
           nb.ProjectId,
           nb.[Title],
           nb.[SortOrder],
           CAST(nb.RowVer AS BIGINT) AS RowVer,
           (SELECT n.NoteId,
                   n.[Title],
                   n.OwnerName,
                   n.StatusKey,
                   CONVERT(CHAR(10), n.TargetDate, 23) AS TargetDate,
                   n.TagsJson,
                   n.VisibilityScope,
                   CAST(n.RowVer AS BIGINT) AS RowVer
            FROM app.Note AS n
            CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, n.ProjectId, n.VisibilityScope) vis
            WHERE n.NotebookId = nb.NotebookId AND n.IsDeleted = 0
              AND vis.CanSee = 1
            ORDER BY n.NoteId
            FOR JSON PATH) AS NotesJson
    FROM app.Notebook AS nb
    CROSS APPLY dbo.ufn_AccessLevel_Resolve(@ActorRole, @ActorUserId, nb.ProjectId, 1) acc
    CROSS APPLY dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, nb.ProjectId, N'notes') cr
    WHERE nb.IsDeleted = 0
      AND (@ProjectId IS NULL OR nb.ProjectId = @ProjectId)
      AND (@ProjectId IS NOT NULL OR acc.AccessLevel IS NOT NULL)
      AND cr.CanRead = 1
    ORDER BY nb.[SortOrder], nb.NotebookId;
END;
GO
