-- usp_ProjectStage_AuthorizeGate — record that the board authorised a stage at its gate.
-- Project ownership check: @ActorUserId must reach the record's project at Manager
--   (FORBIDDEN_ROW 50003): authorising a stage is the board's act, never a contributor's.
-- @GateDecisionId is the decision the board recorded. It must belong to the same project and be
--   live, so a decision from another project can never be stamped onto this stage. NULL clears
--   the link and the stamps again, which is how an authorisation entered by mistake is undone.
-- @Status moves the stage on with the authorisation; the caller may hold it at 'Authorized' or
--   start it at 'In Progress'. Nothing else is written here, so the plan stays the plan.
-- Entity app.ProjectStage (migration 117). Module: governance.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_ProjectStage_AuthorizeGate
    @StageId        INT,
    @RowVer         BIGINT,
    @GateDecisionId INT          = NULL,
    @Status         NVARCHAR(30) = N'Authorized',
    @ActorUserId    INT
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
         @MinLevel = N'Manager', @Permission = N'governance:update', @AllowProjectless = 0;

    SET @Status = ISNULL(NULLIF(TRIM(@Status), N''), N'Authorized');
    IF @Status NOT IN (N'Planned', N'Authorized', N'In Progress', N'In Exception',
                       N'Completed', N'Closed')
        THROW 50004, N'VALIDATION:That is not a stage status', 1;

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

    IF @GateDecisionId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Decision
                       WHERE DecisionId = @GateDecisionId
                         AND ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50004, N'VALIDATION:That decision was not found in this project', 1;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT StageId, [ProjectId], StageNumber, [Status], GateDecisionId, AuthorizedByUserId,
                AuthorizedAtUtc
         FROM app.ProjectStage WHERE StageId = @StageId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.ProjectStage SET
        [Status]           = @Status,
        GateDecisionId     = @GateDecisionId,
        AuthorizedByUserId = CASE WHEN @GateDecisionId IS NULL THEN NULL ELSE @ActorUserId END,
        AuthorizedAtUtc    = CASE WHEN @GateDecisionId IS NULL THEN NULL ELSE @Now END,
        UpdatedAtUtc       = @Now,
        UpdatedBy          = @ActorUserId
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
            (SELECT StageId, [ProjectId], StageNumber, [Status], GateDecisionId,
                    AuthorizedByUserId, AuthorizedAtUtc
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
