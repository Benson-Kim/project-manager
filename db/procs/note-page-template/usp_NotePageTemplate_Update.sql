-- usp_NotePageTemplate_Update — rename, redesign or rewrite a page template (ADR-0093). Who may:
-- internal.usp_NotePageTemplate_AssertWrite (the owner of a personal template, a Manager of a
-- shared template's project), with rowversion concurrency. The scope never changes. The fields
-- pass internal.usp_NotePageTemplate_AssertFields; the name stays unique in its scope. Audited.
-- Answers with the row (as usp_NotePageTemplate_List).
-- THROW 50001 NOT_FOUND, 50002 CONFLICT, 50003 FORBIDDEN_ROW, 50004 VALIDATION, 50005 DUPLICATE.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NotePageTemplate_Update
    @ActorUserId        INT,
    @NotePageTemplateId INT,
    @Name               NVARCHAR(400),
    @Description        NVARCHAR(1000) = NULL,
    @Title              NVARCHAR(400)  = NULL,
    @FontFamily         NVARCHAR(40),
    @FontSize           NVARCHAR(20),
    @Html               NVARCHAR(MAX),
    @RowVer             BIGINT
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

    DECLARE @ProjectId INT, @OwnerUserId INT, @BeforeName NVARCHAR(120);
    EXEC internal.usp_NotePageTemplate_AssertWrite
         @ActorUserId = @ActorUserId, @NotePageTemplateId = @NotePageTemplateId,
         @RowVer = @RowVer, @ProjectId = @ProjectId OUTPUT, @OwnerUserId = @OwnerUserId OUTPUT,
         @Name = @BeforeName OUTPUT;

    IF EXISTS (SELECT 1 FROM app.NotePageTemplate WITH (UPDLOCK, HOLDLOCK)
               WHERE Name = @Name
                 AND NotePageTemplateId <> @NotePageTemplateId
                 AND ((@ProjectId IS NULL AND ProjectId IS NULL AND OwnerUserId = @OwnerUserId)
                      OR ProjectId = @ProjectId))
        THROW 50005, N'DUPLICATE:A page template with this name already exists', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT t.Name, t.Description, t.Title, t.FontFamily, t.FontSize, LEN(t.Html) AS HtmlLength
         FROM app.NotePageTemplate AS t
         WHERE t.NotePageTemplateId = @NotePageTemplateId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);

    UPDATE app.NotePageTemplate
    SET Name         = @Name,
        Description  = @Description,
        Title        = @Title,
        FontFamily   = @FontFamily,
        FontSize     = @FontSize,
        Html         = @Html,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE NotePageTemplateId = @NotePageTemplateId
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:This page template changed since you opened it. Reload and try again', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Update', N'app.NotePageTemplate',
            CAST(@NotePageTemplateId AS NVARCHAR(64)), @Name, @Before,
            (SELECT @Name AS Name, @Description AS Description, @Title AS Title,
                    @FontFamily AS FontFamily, @FontSize AS FontSize, LEN(@Html) AS HtmlLength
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
    WHERE v.NotePageTemplateId = @NotePageTemplateId;
END;
GO
