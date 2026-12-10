-- usp_ProjectStage_Create — insert one app.ProjectStage and return the new row.
-- Project ownership check: @ActorUserId must reach @ProjectId at Manager (FORBIDDEN_ROW 50003),
--   because a stage is how the board divides the project, not day-to-day work.
-- StageNumber is taken while the project row is held (UPDLOCK, HOLDLOCK), so two sessions cannot
--   claim the same one. A caller may name a number; it must be free among the live stages. The
--   unique index is filtered on IsDeleted = 0, so a deleted stage's number can be used again.
-- Dates are checked against each other, never against another stage: stages overlap in real plans.
-- Entity app.ProjectStage (migration 117). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectStage_Create
    @ProjectId      INT,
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
    -- The key a transfer file gave the row; NULL takes a fresh one. It is written here only.
    @ExportUid      UNIQUEIDENTIFIER = NULL,
    @ActorUserId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'governance:create', @AllowProjectless = 0;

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
    IF @StageNumber IS NOT NULL AND @StageNumber < 1
        THROW 50004, N'VALIDATION:A stage number starts at 1', 1;

    DECLARE @Now DATETIME2 = SYSUTCDATETIME();

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK)
    WHERE ProjectId = @ProjectId AND IsDeleted = 0;
    IF @Locked IS NULL
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    IF @StageNumber IS NULL
        SET @StageNumber =
            ISNULL((SELECT MAX(StageNumber) FROM app.ProjectStage
                    WHERE ProjectId = @ProjectId AND IsDeleted = 0), 0) + 1;
    ELSE IF EXISTS (SELECT 1 FROM app.ProjectStage
                    WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND StageNumber = @StageNumber)
        THROW 50004, N'VALIDATION:Another stage already has that number', 1;

    INSERT INTO app.ProjectStage
        ([ProjectId], StageNumber, [Name], StageKind, [Status], PlannedStart, PlannedEnd,
         ActualStart, ActualEnd, BaselineBudget, Objectives, ExportUid, CreatedAtUtc, CreatedBy)
    VALUES
        (@ProjectId, @StageNumber, TRIM(@Name), @StageKind, @Status, @PlannedStart, @PlannedEnd,
         @ActualStart, @ActualEnd, @BaselineBudget, @Objectives, ISNULL(@ExportUid, NEWID()),
         @Now, @ActorUserId);

    DECLARE @StageId INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.ProjectStage', CAST(@StageId AS NVARCHAR(64)),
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
           0 AS WorkPackageCount,
           s.CreatedAtUtc,
           s.UpdatedAtUtc,
           CAST(s.RowVer AS BIGINT) AS RowVer
    FROM app.ProjectStage AS s
    WHERE s.StageId = @StageId;
END;
GO
