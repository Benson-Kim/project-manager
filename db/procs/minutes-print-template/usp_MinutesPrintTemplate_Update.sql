-- usp_MinutesPrintTemplate_Update — rename a saved minutes print template or replace its layout
-- (ADR-0092). Who may: internal.usp_MinutesPrintTemplate_AssertWrite (the owner of a personal
-- template, a Manager of a shared template's project), with rowversion concurrency. The scope never
-- changes. The layout passes internal.usp_MinutesPrintTemplate_AssertLayout; the name stays unique
-- in its scope. Audited. Answers with the row (as usp_MinutesPrintTemplate_List).
-- THROW 50001 NOT_FOUND, 50002 CONFLICT, 50003 FORBIDDEN_ROW, 50004 VALIDATION, 50005 DUPLICATE.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_MinutesPrintTemplate_Update
    @ActorUserId            INT,
    @MinutesPrintTemplateId INT,
    @Name                   NVARCHAR(120),
    @LayoutJson             NVARCHAR(MAX),
    @RowVer                 BIGINT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @Name = NULLIF(LTRIM(RTRIM(@Name)), N'');
    IF @Name IS NULL
        THROW 50004, N'VALIDATION:Enter a template name', 1;

    EXEC internal.usp_MinutesPrintTemplate_AssertLayout @LayoutJson = @LayoutJson;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;

    BEGIN TRAN;

    DECLARE @ProjectId INT, @OwnerUserId INT, @BeforeName NVARCHAR(120);
    EXEC internal.usp_MinutesPrintTemplate_AssertWrite
         @ActorUserId = @ActorUserId, @MinutesPrintTemplateId = @MinutesPrintTemplateId,
         @RowVer = @RowVer, @ProjectId = @ProjectId OUTPUT, @OwnerUserId = @OwnerUserId OUTPUT,
         @Name = @BeforeName OUTPUT;

    IF EXISTS (SELECT 1 FROM app.MinutesPrintTemplate WITH (UPDLOCK, HOLDLOCK)
               WHERE Name = @Name
                 AND MinutesPrintTemplateId <> @MinutesPrintTemplateId
                 AND ((@ProjectId IS NULL AND ProjectId IS NULL AND OwnerUserId = @OwnerUserId)
                      OR ProjectId = @ProjectId))
        THROW 50005, N'DUPLICATE:A print template with this name already exists', 1;

    UPDATE app.MinutesPrintTemplate
    SET Name         = @Name,
        LayoutJson   = @LayoutJson,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE MinutesPrintTemplateId = @MinutesPrintTemplateId
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:This print template changed since you opened it. Reload and try again', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Update', N'app.MinutesPrintTemplate',
            CAST(@MinutesPrintTemplateId AS NVARCHAR(64)), @Name,
            (SELECT @BeforeName AS Name FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            (SELECT @Name AS Name, CAST(1 AS BIT) AS LayoutSaved FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT v.MinutesPrintTemplateId,
           v.Name,
           v.OwnerUserId,
           v.ProjectId,
           v.ProjectName,
           v.LayoutJson,
           v.IsDefault,
           v.CanEdit,
           v.UpdatedAtUtc,
           v.RowVer
    FROM dbo.ufn_MinutesPrintTemplate_Visible(@ActorRole, @ActorUserId) AS v
    WHERE v.MinutesPrintTemplateId = @MinutesPrintTemplateId;
END;
GO
