-- usp_ProjectStage_Delete — soft delete with rowversion concurrency + in-transaction audit.
-- Project ownership check: @ActorUserId must reach the record's project at Manager
--   (FORBIDDEN_ROW 50003).
-- A stage that still holds work packages, or that a tolerance is set against, is refused rather
--   than quietly orphaning them: the user takes the work out of the stage first, so nothing loses
--   the level it was planned at. Both checks run under the project lock, so a work package added
--   at the same moment cannot slip past them.
-- Entity app.ProjectStage (migration 117). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectStage_Delete
    @StageId     INT,
    @RowVer      BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @RowProjectId INT;
    SELECT @RowProjectId = ProjectId
    FROM app.ProjectStage WHERE StageId = @StageId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Stage not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:delete', @AllowProjectless = 0;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @RowProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    -- RowVer check INSIDE the transaction so the concurrency guard is atomic with the UPDATE.
    DECLARE @CurrentVer BIGINT =
        (SELECT CAST(RowVer AS BIGINT) FROM app.ProjectStage WITH (UPDLOCK, HOLDLOCK)
         WHERE StageId = @StageId AND IsDeleted = 0);
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:Stage not found', 1;
    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:Stage was modified by someone else', 1;

    IF EXISTS (SELECT 1 FROM app.KeyDeliverable
               WHERE StageId = @StageId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:Take the work out of this stage first', 1;

    IF EXISTS (SELECT 1 FROM app.Tolerance
               WHERE StageId = @StageId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:Remove this stage''s tolerances first', 1;

    IF EXISTS (SELECT 1 FROM app.FinancialLine AS fl
               JOIN app.Financial AS f ON f.FinancialId = fl.FinancialId
               WHERE fl.StageId = @StageId AND fl.IsDeleted = 0 AND f.IsDeleted = 0)
        THROW 50004, N'VALIDATION:Clear the stage from budget lines first', 1;

    IF EXISTS (SELECT 1 FROM app.QualityRecord
               WHERE StageId = @StageId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:Clear the stage from quality records first', 1;

    IF EXISTS (SELECT 1 FROM app.FollowOnAction
               WHERE StageId = @StageId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:Clear the stage from follow-on actions first', 1;

    IF EXISTS (SELECT 1 FROM app.Lesson
               WHERE StageId = @StageId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:Clear the stage from lessons first', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT StageId, [ProjectId], StageNumber, [Name], StageKind, [Status], PlannedStart,
                PlannedEnd, ActualStart, ActualEnd, BaselineBudget, Objectives, GateDecisionId
         FROM app.ProjectStage WHERE StageId = @StageId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.ProjectStage SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    WHERE StageId = @StageId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.ProjectStage WHERE StageId = @StageId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Stage not found', 1;
        THROW 50002, N'CONFLICT:Stage was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson)
    VALUES (@ActorUserId, N'Delete', N'app.ProjectStage', CAST(@StageId AS NVARCHAR(64)), @Before);

    COMMIT;
END;
GO
