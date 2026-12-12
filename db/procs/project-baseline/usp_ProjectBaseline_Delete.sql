-- usp_ProjectBaseline_Delete — take a baseline out of use (migration 131). Soft delete: the snapshot
-- rows stay with it, and the plan itself is not touched. Rowversion concurrency (50002 CONFLICT);
-- audited (Action 'Delete') under the project lock.
-- Row-level access: Manager + key-deliverables:delete on the baseline's project
--   (dbo.usp_Project_AssertAccess, FORBIDDEN_ROW 50003; Admin bypass); NOT_FOUND when the baseline,
--   or its project, is gone. Returns the baseline's ProjectId.
-- Entity app.ProjectBaseline. Module: key-deliverables (#9).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectBaseline_Delete
    @ProjectBaselineId INT,
    @RowVer            BIGINT,
    @ActorUserId       INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @CurrentVer BIGINT, @RowProjectId INT, @Name NVARCHAR(200);
    SELECT @CurrentVer = CAST(b.RowVer AS BIGINT), @RowProjectId = b.ProjectId, @Name = b.Name
    FROM app.ProjectBaseline AS b
    JOIN app.Project AS p ON p.ProjectId = b.ProjectId AND p.IsDeleted = 0
    WHERE b.ProjectBaselineId = @ProjectBaselineId AND b.IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Baseline not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'key-deliverables:delete', @AllowProjectless = 0;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Baseline was modified by someone else', 1;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK) WHERE ProjectId = @RowProjectId;

    UPDATE app.ProjectBaseline SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE ProjectBaselineId = @ProjectBaselineId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:Baseline was modified by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.ProjectBaseline', CAST(@ProjectBaselineId AS NVARCHAR(64)),
            @RowProjectId, LEFT(@Name, 255),
            (SELECT @ProjectBaselineId AS ProjectBaselineId, @Name AS Name
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT @RowProjectId AS ProjectId;
END;
GO
