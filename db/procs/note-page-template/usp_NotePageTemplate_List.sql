-- usp_NotePageTemplate_List — the page templates the actor may use on one page (ADR-0093): their
-- own personal templates and, with @ProjectId, the shared templates of that project, whose notes
-- the actor must be able to read (dbo.ufn_NotePageTemplate_Visible). A page with no project
-- (@ProjectId NULL) lists the personal templates only.
-- Set 1: the templates, personal first, then by name. Set 2: the built-in starters the actor took
-- out of their own menu (StarterKey). Read only.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NotePageTemplate_List
    @ActorUserId INT,
    @ProjectId   INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    IF @ProjectId IS NOT NULL
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Viewer', @Permission = N'notes:read', @AllowProjectless = 0;

    SELECT v.NotePageTemplateId,
           v.Name,
           v.Description,
           v.Title,
           v.FontFamily,
           v.FontSize,
           v.Html,
           v.OwnerUserId,
           v.ProjectId,
           v.ProjectName,
           v.CanEdit,
           v.UpdatedAtUtc,
           v.RowVer
    FROM dbo.ufn_NotePageTemplate_Visible(@ActorRole, @ActorUserId) AS v
    WHERE v.ProjectId IS NULL OR v.ProjectId = @ProjectId
    ORDER BY CASE WHEN v.ProjectId IS NULL THEN 0 ELSE 1 END, v.Name, v.NotePageTemplateId;

    SELECT h.StarterKey
    FROM app.NotePageTemplateHiddenStarter AS h
    WHERE h.UserId = @ActorUserId
    ORDER BY h.StarterKey;
END;
GO
