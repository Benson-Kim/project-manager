-- usp_Objective_Delete — soft delete with rowversion concurrency + in-transaction audit.
-- Row-level access: the row's project must be accessible (dbo.usp_Project_AssertAccess,
--   FORBIDDEN_ROW 50003; Admin bypass).
-- Entity app.Objective (source: tblProjectObjectives). Module: database-schema-and-procs (#3).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Objective_Delete
    @ObjectiveId INT,
    @RowVer BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @CurrentVer BIGINT, @RowProjectId INT, @DisplayName NVARCHAR(255);
    SELECT @CurrentVer = CAST(RowVer AS BIGINT), @RowProjectId = ProjectId,
           @DisplayName = NULLIF(LEFT(LTRIM(RTRIM(COALESCE([ObjectiveText], [QMeasurable]))), 255), N'')
    FROM app.Objective WHERE ObjectiveId = @ObjectiveId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Objective not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'objectives:delete', @AllowProjectless = 0;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Objective was modified by someone else', 1;

    BEGIN TRAN;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT ObjectiveId, [ProjectId], [QMeasurable], [QSuccess], [QAlignmentStrategy], [ObjectiveText]
         FROM app.Objective WHERE ObjectiveId = @ObjectiveId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.Objective SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE ObjectiveId = @ObjectiveId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Objective WHERE ObjectiveId = @ObjectiveId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Objective not found', 1;
        THROW 50002, N'CONFLICT:Objective was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, @RowProjectId, N'Delete', N'app.Objective', CAST(@ObjectiveId AS NVARCHAR(64)), @DisplayName, @Before);

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'objective', @EntityId = @ObjectiveId;

    COMMIT;
END;
GO
