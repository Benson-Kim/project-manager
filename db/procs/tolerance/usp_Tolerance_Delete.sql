-- usp_Tolerance_Delete — soft delete with rowversion concurrency + in-transaction audit.
-- Project ownership check: @ActorUserId must reach the record's project at Manager
--   (FORBIDDEN_ROW 50003).
-- The level it was held against keeps its own row: removing a tolerance says the board no longer
--   limits that level, not that the stage or work package is gone.
-- Entity app.Tolerance (migration 117). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Tolerance_Delete
    @ToleranceId INT,
    @RowVer      BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @RowProjectId INT;
    SELECT @RowProjectId = ProjectId
    FROM app.Tolerance WHERE ToleranceId = @ToleranceId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Tolerance not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:delete', @AllowProjectless = 0;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @RowProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:Project not found', 1;
    END

    -- RowVer check INSIDE the transaction so the concurrency guard is atomic with the UPDATE.
    DECLARE @CurrentVer BIGINT =
        (SELECT CAST(RowVer AS BIGINT) FROM app.Tolerance
         WHERE ToleranceId = @ToleranceId AND IsDeleted = 0);
    IF @CurrentVer IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:Tolerance not found', 1;
    END
    IF @CurrentVer <> @RowVer
    BEGIN
        ROLLBACK;
        THROW 50002, N'CONFLICT:Tolerance was modified by someone else', 1;
    END

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT ToleranceId, [ProjectId], StageId, KeyDeliverableId, TimePlusDays, TimeMinusDays,
                CostPlusPct, CostMinusPct, CostPlusAmount, CostMinusAmount, ScopeTolerance,
                QualityTolerance, RiskTolerance, BenefitTolerance, ManualStatus, StatusNotes
         FROM app.Tolerance WHERE ToleranceId = @ToleranceId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.Tolerance SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE ToleranceId = @ToleranceId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Tolerance
                       WHERE ToleranceId = @ToleranceId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Tolerance not found', 1;
        THROW 50002, N'CONFLICT:Tolerance was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.Tolerance', CAST(@ToleranceId AS NVARCHAR(64)), @Before);

    COMMIT;
END;
GO
