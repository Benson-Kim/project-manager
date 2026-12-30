-- usp_KeyDeliverable_Reschedule — new dates for an item, from dragging or stretching its Gantt bar
-- or editing a date in the work breakdown (ADR-0027).
--   * An item without sub-items takes @StartDate and @Deadline as given.
--   * An item with sub-items takes its dates from them, so it can only be moved: the whole branch
--     shifts by the same number of working days on the project's calendar (every day in
--     'Calendar' mode; migration 131), and a different length is VALIDATION. The shift is the
--     working days from the current start to @StartDate, and the branch's dates move by it with
--     dbo.ufn_WorkCalendar_AddDays, as applyReschedule in schemas/wbs.ts does.
--   * A milestone is one day, so it can only be moved too: a different length is VALIDATION
--     (ADR-0046). Converting it back into a task is usp_KeyDeliverable_SetMilestone's job.
--   Then the dates of the item and the items above it are rolled up; nothing else can move.
--   * Deadline >= RequestedDate, as Create and Update require (VALIDATION): for the item and for
--     every sub-item a shift moves; the roll-up checks the parents.
-- Row-level access: the row's project must be accessible (dbo.usp_Project_AssertAccess,
--   FORBIDDEN_ROW 50003; Admin bypass); rowversion concurrency on the item (50002 CONFLICT).
-- Each changed row is audited (Action 'Reschedule'). Returns the item's ProjectId.
-- Entity app.KeyDeliverable. Module: key-deliverables (#9).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_KeyDeliverable_Reschedule
    @KeyDeliverableId INT,
    @StartDate        DATETIME2,
    @Deadline         DATETIME2,
    @RowVer           BIGINT,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @StartDate IS NULL OR @Deadline IS NULL
        THROW 50004, N'VALIDATION:A start and an end date are required', 1;
    IF @Deadline < @StartDate
        THROW 50004, N'VALIDATION:Deadline cannot be before StartDate', 1;

    DECLARE @CurrentVer BIGINT, @RowProjectId INT, @CurrentStart DATETIME2, @CurrentEnd DATETIME2,
            @RequestedDate DATETIME2, @IsMilestone BIT, @VisibilityScope VARCHAR(10);
    SELECT @CurrentVer = CAST(RowVer AS BIGINT), @RowProjectId = ProjectId,
           @CurrentStart = StartDate, @CurrentEnd = [Deadline], @RequestedDate = [RequestedDate],
           @IsMilestone = [IsMilestone], @VisibilityScope = VisibilityScope
    FROM app.KeyDeliverable WHERE KeyDeliverableId = @KeyDeliverableId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:KeyDeliverable not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @VisibilityScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:KeyDeliverable not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'key-deliverables:update', @AllowProjectless = 0;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:KeyDeliverable was modified by someone else', 1;

    IF @Deadline < @RequestedDate
        THROW 50004, N'VALIDATION:Deadline cannot be before RequestedDate', 1;

    -- A milestone is a date: dragging it moves the day, and stretching it is refused the way a
    -- parent's stretch is (ADR-0046). Caught here rather than by the one-day CHECK, so the editor
    -- gets a VALIDATION it can show instead of a constraint error.
    IF @IsMilestone = 1 AND DATEDIFF(DAY, @StartDate, @Deadline) <> 0
        THROW 50004, N'VALIDATION:A milestone is one day, so it can be moved, not stretched', 1;

    -- The move is counted from the dates this actor was shown.
    SELECT @CurrentStart = dt.StartDate, @CurrentEnd = dt.Deadline
    FROM dbo.ufn_KeyDeliverable_DatesFor(@ActorRole, @ActorUserId, @RowProjectId, @KeyDeliverableId,
                                         @CurrentStart, @CurrentEnd, 0) AS dt;

    DECLARE @Changed TABLE (
        KeyDeliverableId INT PRIMARY KEY,
        OldStart DATETIME2 NULL, OldEnd DATETIME2 NULL,
        NewStart DATETIME2 NULL, NewEnd DATETIME2 NULL
    );

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK) WHERE ProjectId = @RowProjectId;

    IF EXISTS (SELECT 1 FROM app.KeyDeliverable
               WHERE ParentKeyDeliverableId = @KeyDeliverableId AND IsDeleted = 0)
    BEGIN
        IF @CurrentStart IS NULL OR @CurrentEnd IS NULL
            THROW 50004, N'VALIDATION:Give the sub-items dates first', 1;

        DECLARE @WorkingDaysMode VARCHAR(12), @WorkweekMask TINYINT;
        SELECT @WorkingDaysMode = WorkingDaysMode, @WorkweekMask = WorkweekMask
        FROM app.Project WHERE ProjectId = @RowProjectId;

        DECLARE @Shift INT = dbo.ufn_WorkCalendar_DiffDays(@WorkingDaysMode, @WorkweekMask,
                                                           CAST(@CurrentStart AS DATE), CAST(@StartDate AS DATE));

        IF dbo.ufn_WorkCalendar_AddDays(@WorkingDaysMode, @WorkweekMask, CAST(@CurrentEnd AS DATE), @Shift)
           <> CAST(@Deadline AS DATE)
            THROW 50004, N'VALIDATION:An item with sub-items can be moved, not stretched', 1;

        IF EXISTS (SELECT 1
                   FROM dbo.ufn_KeyDeliverable_Branch(@KeyDeliverableId) AS b
                   JOIN app.KeyDeliverable AS kd ON kd.KeyDeliverableId = b.KeyDeliverableId
                   WHERE b.Depth > 0
                     AND dbo.ufn_WorkCalendar_AddDays(@WorkingDaysMode, @WorkweekMask,
                                                      CAST(kd.[Deadline] AS DATE), @Shift) < kd.[RequestedDate])
            THROW 50004, N'VALIDATION:A sub-item would end before its requested date', 1;

        UPDATE kd SET
            StartDate    = dbo.ufn_WorkCalendar_AddDays(@WorkingDaysMode, @WorkweekMask,
                                                        CAST(kd.StartDate AS DATE), @Shift),
            [Deadline]   = dbo.ufn_WorkCalendar_AddDays(@WorkingDaysMode, @WorkweekMask,
                                                        CAST(kd.[Deadline] AS DATE), @Shift),
            UpdatedAtUtc = SYSUTCDATETIME(),
            UpdatedBy    = @ActorUserId
        OUTPUT inserted.KeyDeliverableId, deleted.StartDate, deleted.[Deadline],
               inserted.StartDate, inserted.[Deadline]
        INTO @Changed (KeyDeliverableId, OldStart, OldEnd, NewStart, NewEnd)
        FROM app.KeyDeliverable AS kd
        JOIN dbo.ufn_KeyDeliverable_Branch(@KeyDeliverableId) AS b
            ON b.KeyDeliverableId = kd.KeyDeliverableId
        WHERE @Shift <> 0
          AND (b.Depth > 0 OR CAST(kd.RowVer AS BIGINT) = @RowVer);
    END
    ELSE
        UPDATE app.KeyDeliverable SET
            StartDate    = @StartDate,
            [Deadline]   = @Deadline,
            UpdatedAtUtc = SYSUTCDATETIME(),
            UpdatedBy    = @ActorUserId
        OUTPUT inserted.KeyDeliverableId, deleted.StartDate, deleted.[Deadline],
               inserted.StartDate, inserted.[Deadline]
        INTO @Changed (KeyDeliverableId, OldStart, OldEnd, NewStart, NewEnd)
        WHERE KeyDeliverableId = @KeyDeliverableId AND IsDeleted = 0
          AND CAST(RowVer AS BIGINT) = @RowVer;

    IF NOT EXISTS (SELECT 1 FROM @Changed WHERE KeyDeliverableId = @KeyDeliverableId)
       AND EXISTS (SELECT 1 FROM app.KeyDeliverable
                   WHERE KeyDeliverableId = @KeyDeliverableId AND CAST(RowVer AS BIGINT) <> @RowVer)
        THROW 50002, N'CONFLICT:KeyDeliverable was modified by someone else', 1;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    SELECT @ActorUserId, N'Reschedule', N'app.KeyDeliverable', CAST(c.KeyDeliverableId AS NVARCHAR(64)),
           @RowProjectId, LEFT(NULLIF(TRIM(kd.[KeyRequirement]), N''), 255),
           (SELECT c.OldStart AS StartDate, c.OldEnd AS [Deadline] FOR JSON PATH, WITHOUT_ARRAY_WRAPPER),
           (SELECT c.NewStart AS StartDate, c.NewEnd AS [Deadline] FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM @Changed AS c
    JOIN app.KeyDeliverable AS kd ON kd.KeyDeliverableId = c.KeyDeliverableId;

    EXEC internal.usp_KeyDeliverable_RollUp
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId, @FromKeyDeliverableId = @KeyDeliverableId;

    EXEC internal.usp_KeyDeliverable_CascadeDependencies
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId;

    EXEC internal.usp_Assignment_SyncProject @ActorUserId = @ActorUserId, @ProjectId = @RowProjectId;

    COMMIT;

    SELECT @RowProjectId AS ProjectId;
END;
GO
