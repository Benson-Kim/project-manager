-- usp_NotePageTemplate_Delete — remove a page template (ADR-0093). Who may:
-- internal.usp_NotePageTemplate_AssertWrite (the owner of a personal template, a Manager of a
-- shared template's project), with rowversion concurrency. A template is a setting, not a record,
-- so it is removed outright; the audit row keeps everything it held. Pages made from it keep their
-- own copy. Answers with the removed id.
-- THROW 50001 NOT_FOUND, 50002 CONFLICT, 50003 FORBIDDEN_ROW.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_NotePageTemplate_Delete
    @ActorUserId        INT,
    @NotePageTemplateId INT,
    @RowVer             BIGINT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @ProjectId INT, @OwnerUserId INT, @Name NVARCHAR(120);
    EXEC internal.usp_NotePageTemplate_AssertWrite
         @ActorUserId = @ActorUserId, @NotePageTemplateId = @NotePageTemplateId,
         @RowVer = @RowVer, @ProjectId = @ProjectId OUTPUT, @OwnerUserId = @OwnerUserId OUTPUT,
         @Name = @Name OUTPUT;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT t.NotePageTemplateId, t.Name, t.Description, t.Title, t.FontFamily, t.FontSize,
                t.Html, t.OwnerUserId, t.ProjectId
         FROM app.NotePageTemplate AS t
         WHERE t.NotePageTemplateId = @NotePageTemplateId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);

    DELETE FROM app.NotePageTemplate
    WHERE NotePageTemplateId = @NotePageTemplateId
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:This page template changed since you opened it. Reload and try again', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, @ProjectId, N'Delete', N'app.NotePageTemplate',
            CAST(@NotePageTemplateId AS NVARCHAR(64)), @Name, @Before);

    COMMIT;

    SELECT @NotePageTemplateId AS NotePageTemplateId;
END;
GO
