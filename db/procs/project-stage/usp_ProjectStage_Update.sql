-- usp_ProjectStage_Update — update one app.ProjectStage with rowversion concurrency.
-- Project ownership check: @ActorUserId must reach the record's project at Manager
--   (FORBIDDEN_ROW 50003).
-- The gate is not set here: usp_ProjectStage_AuthorizeGate owns GateDecisionId and the two
--   authorisation stamps, so editing a stage's plan can never silently record a board decision.
-- The stage number is re-checked under the project lock, because another session may have taken
--   it between the form loading and this call.
-- Entity app.ProjectStage (migration 117). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectStage_Update
    @StageId        INT,
    @RowVer         BIGINT,
    @Name           NVARCHAR(200),
    @StageKind      NVARCHAR(20)  = N'Delivery',
    @Status         NVARCHAR(30)  = N'Planned',
    @StageNumber    INT           = NULL,
    @PlannedStart   DATE          = NULL,
    @PlannedEnd     DATE          = NULL,
    @ActualStart    DATE          = NULL,
    @ActualEnd      DATE          = NULL,
    @BaselineBudget DECIMAL(19,2) = NULL,
    @Objectives     NVARCHAR(MAX) = NULL,
    @ActorUserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @RowProjectId INT, @CurrentNumber INT;
    SELECT @RowProjectId = ProjectId, @CurrentNumber = StageNumber
    FROM app.ProjectStage WHERE StageId = @StageId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:Stage not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:update', @AllowProjectless = 0;

    IF NULLIF(TRIM(@Name), N'') IS NULL
        THROW 50004, N'VALIDATION:A stage needs a name', 1;

    SET @StageKind = ISNULL(NULLIF(TRIM(@StageKind), N''), N'Delivery');
    IF @StageKind NOT IN (N'Initiation', N'Delivery', N'Closure')
        THROW 50004, N'VALIDATION:That is not a stage kind', 1;

    SET @Status = ISNULL(NULLIF(TRIM(@Status), N''), N'Planned');
    IF @Status NOT IN (N'Planned', N'Authorized', N'In Progress', N'In Exception',
                       N'Completed', N'Closed')
        THROW 50004, N'VALIDATION:That is not a stage status', 1;

    IF @PlannedStart IS NOT NULL AND @PlannedEnd IS NOT NULL AND @PlannedEnd < @PlannedStart
        THROW 50004, N'VALIDATION:The planned end comes before the planned start', 1;
    IF @ActualStart IS NOT NULL AND @ActualEnd IS NOT NULL AND @ActualEnd < @ActualStart
        THROW 50004, N'VALIDATION:The actual end comes before the actual start', 1;

    SET @StageNumber = ISNULL(@StageNumber, @CurrentNumber);
    IF @StageNumber < 1
        THROW 50004, N'VALIDATION:A stage number starts at 1', 1;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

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
        (SELECT CAST(RowVer AS BIGINT) FROM app.ProjectStage
         WHERE StageId = @StageId AND IsDeleted = 0);
    IF @CurrentVer IS NULL
    BEGIN
        ROLLBACK;
        THROW 50001, N'NOT_FOUND:Stage not found', 1;
    END
    IF @CurrentVer <> @RowVer
    BEGIN
        ROLLBACK;
        THROW 50002, N'CONFLICT:Stage was modified by someone else', 1;
    END

    IF EXISTS (SELECT 1 FROM app.ProjectStage
               WHERE ProjectId = @RowProjectId AND IsDeleted = 0
                 AND StageNumber = @StageNumber AND StageId <> @StageId)
        THROW 50004, N'VALIDATION:Another stage already has that number', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT StageId, [ProjectId], StageNumber, [Name], StageKind, [Status], PlannedStart,
                PlannedEnd, ActualStart, ActualEnd, BaselineBudget, Objectives, GateDecisionId
         FROM app.ProjectStage WHERE StageId = @StageId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.ProjectStage SET
        StageNumber    = @StageNumber,
        [Name]         = TRIM(@Name),
        StageKind      = @StageKind,
        [Status]       = @Status,
        PlannedStart   = @PlannedStart,
        PlannedEnd     = @PlannedEnd,
        ActualStart    = @ActualStart,
        ActualEnd      = @ActualEnd,
        BaselineBudget = @BaselineBudget,
        Objectives     = @Objectives,
        UpdatedAtUtc   = @Now,
        UpdatedBy      = @ActorUserId
    WHERE StageId = @StageId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.ProjectStage WHERE StageId = @StageId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:Stage not found', 1;
        THROW 50002, N'CONFLICT:Stage was modified by someone else', 1;
    END

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.ProjectStage', CAST(@StageId AS NVARCHAR(64)), @Before,
            (SELECT StageId, [ProjectId], StageNumber, [Name], StageKind, [Status], PlannedStart,
                    PlannedEnd, ActualStart, ActualEnd, BaselineBudget, Objectives, GateDecisionId
             FROM app.ProjectStage WHERE StageId = @StageId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT s.StageId,
           s.[ProjectId],
           s.StageNumber,
           s.[Name],
           s.StageKind,
           s.[Status],
           s.PlannedStart,
           s.PlannedEnd,
           s.ActualStart,
           s.ActualEnd,
           s.BaselineBudget,
           s.Objectives,
           s.GateDecisionId,
           s.AuthorizedByUserId,
           s.AuthorizedAtUtc,
           (SELECT COUNT(*) FROM app.KeyDeliverable AS k
            WHERE k.StageId = s.StageId AND k.IsDeleted = 0) AS WorkPackageCount,
           s.CreatedAtUtc,
           s.UpdatedAtUtc,
           CAST(s.RowVer AS BIGINT) AS RowVer
    FROM app.ProjectStage AS s
    WHERE s.StageId = @StageId;
END;
GO
