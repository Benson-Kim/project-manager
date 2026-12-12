-- usp_MinutesPrintTemplate_Delete — remove a saved minutes print template (ADR-0092). Who may:
-- internal.usp_MinutesPrintTemplate_AssertWrite (the owner of a personal template, a Manager of a
-- shared template's project), with rowversion concurrency. A template is a setting, not a record,
-- so it is removed outright; the audit row keeps its name and layout. Meetings that copied its
-- layout keep their own copy. Answers with the removed id.
-- THROW 50001 NOT_FOUND, 50002 CONFLICT, 50003 FORBIDDEN_ROW.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_MinutesPrintTemplate_Delete
    @ActorUserId            INT,
    @MinutesPrintTemplateId INT,
    @RowVer                 BIGINT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @ProjectId INT, @OwnerUserId INT, @Name NVARCHAR(120);
    EXEC internal.usp_MinutesPrintTemplate_AssertWrite
         @ActorUserId = @ActorUserId, @MinutesPrintTemplateId = @MinutesPrintTemplateId,
         @RowVer = @RowVer, @ProjectId = @ProjectId OUTPUT, @OwnerUserId = @OwnerUserId OUTPUT,
         @Name = @Name OUTPUT;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT t.MinutesPrintTemplateId, t.Name, t.OwnerUserId, t.ProjectId, t.IsDefault,
                JSON_QUERY(t.LayoutJson) AS Layout
         FROM app.MinutesPrintTemplate AS t
         WHERE t.MinutesPrintTemplateId = @MinutesPrintTemplateId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);

    DELETE FROM app.MinutesPrintTemplate
    WHERE MinutesPrintTemplateId = @MinutesPrintTemplateId
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:This print template changed since you opened it. Reload and try again', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, @ProjectId, N'Delete', N'app.MinutesPrintTemplate',
            CAST(@MinutesPrintTemplateId AS NVARCHAR(64)), @Name, @Before);

    COMMIT;

    SELECT @MinutesPrintTemplateId AS MinutesPrintTemplateId;
END;
GO
