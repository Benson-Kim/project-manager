-- usp_NotePageTemplate_Create — save a page template (ADR-0093).
--   @ProjectId NULL: a personal template of the actor (any active user).
--   @ProjectId set: a template shared with that project's members; the actor must manage the
--   project, as for sharing a minutes print template.
-- The fields pass internal.usp_NotePageTemplate_AssertFields. A name is unique within its scope
-- (the actor's personal templates, or the project's shared ones), checked under a range lock and
-- backed by a unique index; at most 100 templates per scope. Audited. Answers with the new row (as
-- usp_NotePageTemplate_List).
-- THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW, 50004 VALIDATION, 50005 DUPLICATE, 50006 QUOTA_EXCEEDED.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NotePageTemplate_Create
    @ActorUserId INT,
    @Name        NVARCHAR(400),
    @Description NVARCHAR(1000) = NULL,
    @Title       NVARCHAR(400)  = NULL,
    @FontFamily  NVARCHAR(40),
    @FontSize    NVARCHAR(20),
    @Html        NVARCHAR(MAX),
    @ProjectId   INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC internal.usp_NotePageTemplate_AssertFields
         @Name = @Name OUTPUT, @Description = @Description OUTPUT, @Title = @Title OUTPUT,
         @FontFamily = @FontFamily, @FontSize = @FontSize, @Html = @Html;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    BEGIN TRAN;

    IF @ProjectId IS NOT NULL
    BEGIN
        DECLARE @Locked INT;
        SELECT @Locked = ProjectId
        FROM app.Project WITH (UPDLOCK, HOLDLOCK)
        WHERE ProjectId = @ProjectId AND IsDeleted = 0;
        IF @Locked IS NULL
            THROW 50001, N'NOT_FOUND:Project not found', 1;

        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Manager', @AllowProjectless = 0;
    END;

    IF EXISTS (SELECT 1 FROM app.NotePageTemplate WITH (UPDLOCK, HOLDLOCK)
               WHERE Name = @Name
                 AND ((@ProjectId IS NULL AND ProjectId IS NULL AND OwnerUserId = @ActorUserId)
                      OR ProjectId = @ProjectId))
        THROW 50005, N'DUPLICATE:A page template with this name already exists', 1;

    IF (SELECT COUNT(*) FROM app.NotePageTemplate WITH (UPDLOCK, HOLDLOCK)
        WHERE (@ProjectId IS NULL AND ProjectId IS NULL AND OwnerUserId = @ActorUserId)
           OR ProjectId = @ProjectId) >= 100
        THROW 50006, N'QUOTA_EXCEEDED:There are already 100 page templates here. Remove one to save another', 1;

    INSERT INTO app.NotePageTemplate
        (Name, Description, Title, FontFamily, FontSize, Html, OwnerUserId, ProjectId, CreatedBy)
    VALUES
        (@Name, @Description, @Title, @FontFamily, @FontSize, @Html, @ActorUserId, @ProjectId, @ActorUserId);
    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Create', N'app.NotePageTemplate', CAST(@Id AS NVARCHAR(64)), @Name,
            (SELECT @Id AS NotePageTemplateId, @Name AS Name, @Description AS Description,
                    @Title AS Title, @FontFamily AS FontFamily, @FontSize AS FontSize,
                    @ProjectId AS ProjectId, LEN(@Html) AS HtmlLength
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    COMMIT;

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
    WHERE v.NotePageTemplateId = @Id;
END;
GO
