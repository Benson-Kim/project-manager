-- usp_MinutesPrintTemplate_AssertWrite — who may change one saved minutes print template
-- (ADR-0092), shared by Update, Delete and SetDefault: locks the template row, then
--   * a personal template (ProjectId NULL): its owner only; anyone else is told it does not exist;
--   * a shared template: a Manager of its live project (dbo.usp_Project_AssertAccess);
--   * @RowVer must be the row's current version.
-- Answers the row's scope and name through the OUTPUT parameters.
-- Internal: inside the writer's transaction; it refuses to run outside one.
-- THROW 50001 NOT_FOUND, 50002 CONFLICT, 50003 FORBIDDEN_ROW, 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_MinutesPrintTemplate_AssertWrite
    @ActorUserId            INT,
    @MinutesPrintTemplateId INT,
    @RowVer                 BIGINT,
    @ProjectId              INT           OUTPUT,
    @OwnerUserId            INT           OUTPUT,
    @Name                   NVARCHAR(120) OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:A print template is changed inside its own save', 1;

    DECLARE @CurrentVer BIGINT;
    SELECT @CurrentVer = CAST(t.RowVer AS BIGINT), @ProjectId = t.ProjectId,
           @OwnerUserId = t.OwnerUserId, @Name = t.Name
    FROM app.MinutesPrintTemplate AS t WITH (UPDLOCK, HOLDLOCK)
    WHERE t.MinutesPrintTemplateId = @MinutesPrintTemplateId;

    IF @CurrentVer IS NULL OR (@ProjectId IS NULL AND @OwnerUserId <> @ActorUserId)
        THROW 50001, N'NOT_FOUND:Print template not found', 1;

    IF @ProjectId IS NOT NULL
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Print template not found', 1;
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Manager', @AllowProjectless = 0;
    END;

    IF @RowVer IS NULL OR @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:This print template changed since you opened it. Reload and try again', 1;
END;
GO
