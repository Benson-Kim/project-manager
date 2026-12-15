-- usp_Project_SetTemplate — mark a project as a template for new projects, or stop it being one
-- (ADR-0092). A template stays an ordinary project; the flag only puts it in the list new projects
-- start from (usp_Project_Clone copies any project its caller can read).
-- Row-level access: Manager on the project, or an Admin (dbo.usp_Project_AssertAccess;
--   FORBIDDEN_ROW 50003). The charter never takes per-person overrides, so no @Permission.
-- Concurrency: @RowVer must match the project's current version (CONFLICT 50002).
-- Audited in-transaction with ProjectId and the project's name. The flag is not searchable text,
-- so the project's search row is left as it is. Answers ProjectId, IsTemplate, UpdatedAtUtc, RowVer.
-- THROW 50001 NOT_FOUND, 50002 CONFLICT, 50003 FORBIDDEN_ROW, 50004 VALIDATION.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Project_SetTemplate
    @ActorUserId INT,
    @ProjectId   INT,
    @IsTemplate  BIT,
    @RowVer      BIGINT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @IsTemplate IS NULL
        THROW 50004, N'VALIDATION:IsTemplate must be true or false', 1;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @MinLevel = N'Manager';

    BEGIN TRAN;

    DECLARE @CurrentVer BIGINT, @ProjectName NVARCHAR(255), @Before BIT;
    SELECT @CurrentVer = CAST(RowVer AS BIGINT), @ProjectName = ProjectName, @Before = IsTemplate
    FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;
    IF @RowVer IS NULL OR @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Project was modified by someone else', 1;

    UPDATE app.Project SET
        IsTemplate   = @IsTemplate,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE ProjectId = @ProjectId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Project was modified by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Update', N'app.Project', CAST(@ProjectId AS NVARCHAR(64)),
            NULLIF(LEFT(LTRIM(RTRIM(@ProjectName)), 255), N''),
            (SELECT @ProjectId AS ProjectId, @Before AS IsTemplate FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
            (SELECT @ProjectId AS ProjectId, @IsTemplate AS IsTemplate FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT ProjectId,
           IsTemplate,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.Project
    WHERE ProjectId = @ProjectId;
END;
GO
