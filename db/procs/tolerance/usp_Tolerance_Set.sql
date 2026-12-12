-- usp_Tolerance_Set — create or replace one app.Tolerance row and return it.
-- Project ownership check: @ActorUserId must reach @ProjectId at Manager (FORBIDDEN_ROW 50003):
--   tolerances are what the board delegates, so only a project manager sets them.
-- One row per level: @StageId names a stage, @KeyDeliverableId a work package, and both NULL the
--   project itself. Naming both is refused (CK_Tolerance_Scope says the same at the table).
--   Each id is checked against @ProjectId with IsDeleted = 0 inside the transaction, so a stage or
--   deliverable from another project can never be given this project's tolerance.
-- @ToleranceId NULL creates; otherwise the row is updated under its @RowVer, checked both on the
--   lock and in the UPDATE. A second row for a level that already has one is refused, so the
--   evaluator never has two answers for the same question.
-- Entity app.Tolerance (migration 117). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_Tolerance_Set
    @ProjectId        INT,
    @ToleranceId      INT            = NULL,
    @RowVer           BIGINT         = NULL,
    @StageId          INT            = NULL,
    @KeyDeliverableId INT            = NULL,
    @TimePlusDays     INT            = NULL,
    @TimeMinusDays    INT            = NULL,
    @CostPlusPct      DECIMAL(5,2)   = NULL,
    @CostMinusPct     DECIMAL(5,2)   = NULL,
    @CostPlusAmount   DECIMAL(19,2)  = NULL,
    @CostMinusAmount  DECIMAL(19,2)  = NULL,
    @ScopeTolerance   NVARCHAR(1000) = NULL,
    @QualityTolerance NVARCHAR(1000) = NULL,
    @RiskTolerance    NVARCHAR(1000) = NULL,
    @BenefitTolerance NVARCHAR(1000) = NULL,
    @ManualStatus     NVARCHAR(20)   = NULL,
    @StatusNotes      NVARCHAR(MAX)  = NULL,
    -- The key a transfer file gave the row; NULL takes a fresh one. It is written here only.
    @ExportUid        UNIQUEIDENTIFIER = NULL,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:update', @AllowProjectless = 0;

    IF @StageId IS NOT NULL AND @KeyDeliverableId IS NOT NULL
        THROW 50004, N'VALIDATION:A tolerance belongs to one level, not two', 1;

    SET @ManualStatus = NULLIF(TRIM(ISNULL(@ManualStatus, N'')), N'');
    IF @ManualStatus IS NOT NULL AND @ManualStatus NOT IN (N'Green', N'Amber', N'Red')
        THROW 50004, N'VALIDATION:That is not a status', 1;

    IF (@TimePlusDays IS NOT NULL AND @TimePlusDays < 0)
       OR (@TimeMinusDays IS NOT NULL AND @TimeMinusDays < 0)
        THROW 50004, N'VALIDATION:A time tolerance is a number of days, from zero up', 1;
    IF (@CostPlusPct IS NOT NULL AND @CostPlusPct < 0)
       OR (@CostMinusPct IS NOT NULL AND @CostMinusPct < 0)
        THROW 50004, N'VALIDATION:A cost percentage runs from zero up', 1;
    IF (@CostPlusAmount IS NOT NULL AND @CostPlusAmount < 0)
       OR (@CostMinusAmount IS NOT NULL AND @CostMinusAmount < 0)
        THROW 50004, N'VALIDATION:A cost amount runs from zero up', 1;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    IF @StageId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.ProjectStage
                       WHERE StageId = @StageId AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That stage was not found in this project', 1;

    IF @KeyDeliverableId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.KeyDeliverable
                       WHERE KeyDeliverableId = @KeyDeliverableId
                         AND ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That work package was not found in this project', 1;

    IF EXISTS (SELECT 1 FROM app.Tolerance
               WHERE ProjectId = @ProjectId AND IsDeleted = 0
                 AND ISNULL(StageId, 0) = ISNULL(@StageId, 0)
                 AND ISNULL(KeyDeliverableId, 0) = ISNULL(@KeyDeliverableId, 0)
                 AND (@ToleranceId IS NULL OR ToleranceId <> @ToleranceId))
        THROW 50004, N'VALIDATION:That level already has a set of tolerances', 1;

    IF @ToleranceId IS NULL
    BEGIN
        INSERT INTO app.Tolerance
            ([ProjectId], StageId, KeyDeliverableId, TimePlusDays, TimeMinusDays, CostPlusPct,
             CostMinusPct, CostPlusAmount, CostMinusAmount, ScopeTolerance, QualityTolerance,
             RiskTolerance, BenefitTolerance, ManualStatus, StatusNotes, ExportUid, CreatedAtUtc,
             CreatedBy)
        VALUES
            (@ProjectId, @StageId, @KeyDeliverableId, @TimePlusDays, @TimeMinusDays, @CostPlusPct,
             @CostMinusPct, @CostPlusAmount, @CostMinusAmount, @ScopeTolerance, @QualityTolerance,
             @RiskTolerance, @BenefitTolerance, @ManualStatus, @StatusNotes,
             ISNULL(@ExportUid, NEWID()), @Now, @ActorUserId);

        SET @ToleranceId = SCOPE_IDENTITY();

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
        VALUES (@ActorUserId, N'Create', N'app.Tolerance', CAST(@ToleranceId AS NVARCHAR(64)),
                (SELECT ToleranceId, [ProjectId], StageId, KeyDeliverableId, TimePlusDays,
                        TimeMinusDays, CostPlusPct, CostMinusPct, CostPlusAmount, CostMinusAmount,
                        ScopeTolerance, QualityTolerance, RiskTolerance, BenefitTolerance,
                        ManualStatus, StatusNotes
                 FROM app.Tolerance WHERE ToleranceId = @ToleranceId
                 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END
    ELSE
    BEGIN
        -- RowVer check INSIDE the transaction so the concurrency guard is atomic with the UPDATE.
        DECLARE @CurrentVer BIGINT =
            (SELECT CAST(RowVer AS BIGINT) FROM app.Tolerance
             WHERE ToleranceId = @ToleranceId AND ProjectId = @ProjectId AND IsDeleted = 0);
        IF @CurrentVer IS NULL
        BEGIN
            ROLLBACK;
            THROW 50001, N'NOT_FOUND:Tolerance not found', 1;
        END
        IF @RowVer IS NULL OR @CurrentVer <> @RowVer
        BEGIN
            ROLLBACK;
            THROW 50002, N'CONFLICT:Tolerance was modified by someone else', 1;
        END

        DECLARE @Before NVARCHAR(MAX) =
            (SELECT ToleranceId, [ProjectId], StageId, KeyDeliverableId, TimePlusDays,
                    TimeMinusDays, CostPlusPct, CostMinusPct, CostPlusAmount, CostMinusAmount,
                    ScopeTolerance, QualityTolerance, RiskTolerance, BenefitTolerance,
                    ManualStatus, StatusNotes
             FROM app.Tolerance WHERE ToleranceId = @ToleranceId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

        UPDATE app.Tolerance SET
            StageId          = @StageId,
            KeyDeliverableId = @KeyDeliverableId,
            TimePlusDays     = @TimePlusDays,
            TimeMinusDays    = @TimeMinusDays,
            CostPlusPct      = @CostPlusPct,
            CostMinusPct     = @CostMinusPct,
            CostPlusAmount   = @CostPlusAmount,
            CostMinusAmount  = @CostMinusAmount,
            ScopeTolerance   = @ScopeTolerance,
            QualityTolerance = @QualityTolerance,
            RiskTolerance    = @RiskTolerance,
            BenefitTolerance = @BenefitTolerance,
            ManualStatus     = @ManualStatus,
            StatusNotes      = @StatusNotes,
            UpdatedAtUtc     = @Now,
            UpdatedBy        = @ActorUserId
        WHERE ToleranceId = @ToleranceId AND ProjectId = @ProjectId AND IsDeleted = 0
          AND CAST(RowVer AS BIGINT) = @RowVer;
        IF @@ROWCOUNT = 0
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM app.Tolerance
                           WHERE ToleranceId = @ToleranceId AND IsDeleted = 0)
                THROW 50001, N'NOT_FOUND:Tolerance not found', 1;
            THROW 50002, N'CONFLICT:Tolerance was modified by someone else', 1;
        END

        INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
        VALUES (@ActorUserId, N'Update', N'app.Tolerance', CAST(@ToleranceId AS NVARCHAR(64)),
                @Before,
                (SELECT ToleranceId, [ProjectId], StageId, KeyDeliverableId, TimePlusDays,
                        TimeMinusDays, CostPlusPct, CostMinusPct, CostPlusAmount, CostMinusAmount,
                        ScopeTolerance, QualityTolerance, RiskTolerance, BenefitTolerance,
                        ManualStatus, StatusNotes
                 FROM app.Tolerance WHERE ToleranceId = @ToleranceId
                 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));
    END

    COMMIT;

    SELECT t.ToleranceId,
           t.[ProjectId],
           t.StageId,
           t.KeyDeliverableId,
           t.TimePlusDays,
           t.TimeMinusDays,
           t.CostPlusPct,
           t.CostMinusPct,
           t.CostPlusAmount,
           t.CostMinusAmount,
           t.ScopeTolerance,
           t.QualityTolerance,
           t.RiskTolerance,
           t.BenefitTolerance,
           t.ManualStatus,
           t.StatusNotes,
           s.StageNumber,
           ISNULL(s.[Name], k.[KeyRequirement]) AS ScopeName,
           CASE WHEN t.StageId IS NOT NULL THEN N'Stage'
                WHEN t.KeyDeliverableId IS NOT NULL THEN N'WorkPackage'
                ELSE N'Project' END AS ScopeKind,
           COALESCE(s.PlannedEnd, k.Deadline, p.EndDate) AS PlannedEnd,
           COALESCE(s.ActualEnd, k.ActualDate) AS ActualEnd,
           COALESCE(s.BaselineBudget, k.Budget) AS BaselineBudget,
           t.CreatedAtUtc,
           t.UpdatedAtUtc,
           CAST(t.RowVer AS BIGINT) AS RowVer
    FROM app.Tolerance AS t
    JOIN app.Project AS p ON p.ProjectId = t.ProjectId
    LEFT JOIN app.ProjectStage AS s ON s.StageId = t.StageId AND s.IsDeleted = 0
    LEFT JOIN app.KeyDeliverable AS k
           ON k.KeyDeliverableId = t.KeyDeliverableId AND k.IsDeleted = 0
    WHERE t.ToleranceId = @ToleranceId;
END;
GO
