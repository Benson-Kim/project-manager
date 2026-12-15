-- usp_MinutesPrintTemplate_Create — save a minutes print layout as a template (ADR-0092).
--   @ProjectId NULL: a personal template of the actor (any active user).
--   @ProjectId set: a template shared with that project's members; the actor must manage the project.
-- The layout passes internal.usp_MinutesPrintTemplate_AssertLayout. A name is unique within its
-- scope (the actor's personal templates, or the project's shared ones), checked under a range lock
-- and backed by a unique index; at most 100 templates per scope. A new template is never the default.
-- Audited. Answers with the new row (as usp_MinutesPrintTemplate_List).
-- THROW 50001 NOT_FOUND, 50003 FORBIDDEN_ROW, 50004 VALIDATION, 50005 DUPLICATE.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_MinutesPrintTemplate_Create
    @ActorUserId INT,
    @Name        NVARCHAR(120),
    @LayoutJson  NVARCHAR(MAX),
    @ProjectId   INT = NULL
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

    IF EXISTS (SELECT 1 FROM app.MinutesPrintTemplate WITH (UPDLOCK, HOLDLOCK)
               WHERE Name = @Name
                 AND ((@ProjectId IS NULL AND ProjectId IS NULL AND OwnerUserId = @ActorUserId)
                      OR ProjectId = @ProjectId))
        THROW 50005, N'DUPLICATE:A print template with this name already exists', 1;

    IF (SELECT COUNT(*) FROM app.MinutesPrintTemplate WITH (UPDLOCK, HOLDLOCK)
        WHERE (@ProjectId IS NULL AND ProjectId IS NULL AND OwnerUserId = @ActorUserId)
           OR ProjectId = @ProjectId) >= 100
        THROW 50004, N'VALIDATION:There are already 100 print templates here. Remove one to save another', 1;

    INSERT INTO app.MinutesPrintTemplate (Name, OwnerUserId, ProjectId, LayoutJson, IsDefault, CreatedBy)
    VALUES (@Name, @ActorUserId, @ProjectId, @LayoutJson, 0, @ActorUserId);
    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Create', N'app.MinutesPrintTemplate', CAST(@Id AS NVARCHAR(64)), @Name,
            (SELECT @Id AS MinutesPrintTemplateId, @Name AS Name, @ProjectId AS ProjectId,
                    CAST(0 AS BIT) AS IsDefault
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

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
    WHERE v.MinutesPrintTemplateId = @Id;
END;
GO
