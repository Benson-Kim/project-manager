-- usp_KeyDeliverable_Update — full-row update with rowversion concurrency (50002 CONFLICT),
-- replaces assignee set atomically, in-transaction audit (includes assignee delta).
-- Row-level access: the row's project must be accessible (dbo.usp_Project_AssertAccess,
--   FORBIDDEN_ROW 50003; Admin bypass). The project key is immutable:
--   @ProjectId is accepted but ignored (DB standard).
-- Priority and Status must be live options of their lists, or unchanged (ADR-0022, VALIDATION 50004).
-- Work breakdown (ADR-0027): the place in the breakdown changes only through usp_KeyDeliverable_Move.
--   An item with sub-items takes its dates from them, so sending other dates for it is VALIDATION;
--   after the update its parents' dates are rolled up. Callers from before migration 032 send
--   neither @StartDate nor @ColorSet: a NULL @StartDate keeps the start date, and @ColorSet = 0
--   keeps the colour (with @ColorSet = 1, a NULL @Color means the parent's colour).
-- Entity app.KeyDeliverable (source: tblKeyRequirementsDeliverable). Module: key-deliverables (#9).
-- Dates in order (VALIDATION 50004) only when one of the pair changes: an item saved with them
--   inverted before the rule existed can still be edited without rewriting its history.
-- A milestone (ADR-0046) is one day: this proc derives its end from its start rather than taking
--   one, and whether it is a milestone changes only through usp_KeyDeliverable_SetMilestone — this
--   proc neither accepts nor alters the flag, so the details sheet cannot turn an item into one.
-- Budget (ADR-0052) follows the @ColorSet pattern: @BudgetSet = 0 keeps it, so a caller from before
--   migration 051 cannot clear it. An item with sub-items takes its budget from them, as it does its
--   dates, so a different budget for it is VALIDATION. The note has its own proc
--   (usp_KeyDeliverable_SetNote) because it autosaves while the rest of the form is open.
-- PercentComplete and PlannedHours (migration 131) follow the @BudgetSet pattern: @...Set = 0 keeps
--   the stored value. An item with sub-items takes both from them (internal.usp_KeyDeliverable_RollUp
--   keeps its progress), so a different value for it is VALIDATION. What the actor was shown for it
--   (ufn_KeyDeliverable_DatesFor, ufn_KeyDeliverable_ProgressFor) may differ from what is stored, and
--   sending that back changes nothing.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_KeyDeliverable_Update
    @KeyDeliverableId INT,
    @ProjectId        INT           = NULL,
    @KeyRequirement   NVARCHAR(MAX) = NULL,
    @RequestedDate    DATETIME2     = NULL,
    @StartDate        DATETIME2     = NULL,
    @Deadline         DATETIME2     = NULL,
    @ActualDate       DATETIME2     = NULL,
    @AssigneeIds      NVARCHAR(MAX) = NULL,   -- JSON array e.g. '[1,2,3]' or NULL = clear all
    @Priority         NVARCHAR(255) = NULL,
    @Status           NVARCHAR(255) = NULL,
    @Color            VARCHAR(10)   = NULL,
    @ColorSet         BIT           = 0,
    @Budget           DECIMAL(19, 2) = NULL,
    @BudgetSet        BIT           = 0,
    @PercentComplete  DECIMAL(5, 2) = NULL,
    @PercentCompleteSet BIT         = 0,
    @PlannedHours     DECIMAL(9, 2) = NULL,
    @PlannedHoursSet  BIT           = 0,
    @VisibilityScope  VARCHAR(10)   = NULL,
    -- Work package fields (migration 117), as one Set-flag group: a datasheet cell edit sends
    -- @WorkPackageSet = 0 and the six columns are left exactly as they are.
    @WorkPackageSet            BIT           = 0,
    @StageId                   INT           = NULL,
    @NodeKind                  NVARCHAR(20)  = NULL,
    @TeamManagerStakeholderId  INT           = NULL,
    @ReportingFrequency        NVARCHAR(50)  = NULL,
    @WorkPackageConstraints    NVARCHAR(MAX) = NULL,
    @WorkPackageAuthorizedAtUtc DATETIME2    = NULL,
    @RowVer           BIGINT,
    @ActorUserId      INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @VisibilityScope = NULLIF(LTRIM(RTRIM(@VisibilityScope)), '');
    IF @VisibilityScope IS NOT NULL AND @VisibilityScope NOT IN ('Internal', 'Shared')
        THROW 50004, N'VALIDATION:VisibilityScope must be Internal or Shared', 1;

    DECLARE @CurrentVer BIGINT, @RowProjectId INT,
            @CurrentPriority NVARCHAR(255), @CurrentStatus NVARCHAR(255),
            @CurrentStart DATETIME2, @CurrentEnd DATETIME2, @CurrentColor VARCHAR(10),
            @CurrentRequested DATETIME2, @IsMilestone BIT, @CurrentBudget DECIMAL(19, 2),
            @CurrentScope VARCHAR(10), @CurrentPercent DECIMAL(5, 2), @CurrentHours DECIMAL(9, 2);
    SELECT @CurrentVer = CAST(RowVer AS BIGINT), @RowProjectId = ProjectId,
           @CurrentPriority = [Priority], @CurrentStatus = [Status],
           @CurrentStart = StartDate, @CurrentEnd = [Deadline], @CurrentColor = Color,
           @CurrentRequested = [RequestedDate], @IsMilestone = [IsMilestone], @CurrentBudget = Budget,
           @CurrentScope = VisibilityScope, @CurrentPercent = PercentComplete,
           @CurrentHours = PlannedHours
    FROM app.KeyDeliverable WHERE KeyDeliverableId = @KeyDeliverableId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:KeyDeliverable not found', 1;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF EXISTS (
        SELECT 1
        FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @RowProjectId, @CurrentScope)
        WHERE CanSee = 0
    )
        THROW 50001, N'NOT_FOUND:KeyDeliverable not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'key-deliverables:update', @AllowProjectless = 0;
    SET @ProjectId = @RowProjectId;

    DECLARE @NextScope VARCHAR(10) = COALESCE(@VisibilityScope, @CurrentScope);
    IF @NextScope = 'Internal'
       AND @ActorRole <> N'Admin'
       AND EXISTS (
           SELECT 1
           FROM app.ProjectAssignee pa
           WHERE pa.ProjectId = @RowProjectId
             AND pa.UserId = @ActorUserId
             AND pa.IsDeleted = 0
             AND pa.IsExternal = 1
       )
        THROW 50003, N'FORBIDDEN_ROW:External members cannot mark items internal', 1;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:KeyDeliverable was modified by someone else', 1;

    IF EXISTS (SELECT 1 FROM app.KeyDeliverable
               WHERE ParentKeyDeliverableId = @KeyDeliverableId AND IsDeleted = 0)
    BEGIN
        SELECT @StartDate = CASE WHEN CAST(@StartDate AS DATE) = CAST(dt.StartDate AS DATE)
                                 THEN @CurrentStart ELSE @StartDate END,
               @Deadline  = CASE WHEN ISNULL(CAST(@Deadline AS DATE), '00010101')
                                      = ISNULL(CAST(dt.Deadline AS DATE), '00010101')
                                 THEN @CurrentEnd ELSE @Deadline END
        FROM dbo.ufn_KeyDeliverable_DatesFor(@ActorRole, @ActorUserId, @RowProjectId, @KeyDeliverableId,
                                             @CurrentStart, @CurrentEnd, 0) AS dt;
        IF @PercentCompleteSet = 1
           AND EXISTS (SELECT 1
                       FROM dbo.ufn_KeyDeliverable_ProgressFor(@RowProjectId, @ActorRole, @ActorUserId, 0) AS pr
                       WHERE pr.KeyDeliverableId = @KeyDeliverableId
                         AND CAST(ROUND(pr.Progress, 2) AS DECIMAL(5, 2)) = @PercentComplete)
            SET @PercentCompleteSet = 0;
    END;

    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'key-deliverable.priority', @Label = @Priority OUTPUT,
         @CurrentLabel = @CurrentPriority;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'key-deliverable.status', @Label = @Status OUTPUT,
         @CurrentLabel = @CurrentStatus;

    IF @Deadline < @RequestedDate
       AND (@CurrentRequested IS NULL OR @CurrentEnd IS NULL
            OR CAST(@RequestedDate AS DATE) <> CAST(@CurrentRequested AS DATE)
            OR CAST(@Deadline AS DATE) <> CAST(@CurrentEnd AS DATE))
        THROW 50004, N'VALIDATION:Deadline cannot be before RequestedDate', 1;

    IF @ColorSet = 0
        SET @Color = @CurrentColor;
    ELSE IF @Color IS NOT NULL AND @Color NOT IN ('red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray')
        THROW 50004, N'VALIDATION:Unknown colour', 1;

    IF @BudgetSet = 0
        SET @Budget = @CurrentBudget;
    ELSE IF @Budget < 0
        THROW 50004, N'VALIDATION:A budget cannot be negative', 1;

    IF @PercentCompleteSet = 0
        SET @PercentComplete = @CurrentPercent;
    ELSE IF @PercentComplete < 0 OR @PercentComplete > 100
        THROW 50004, N'VALIDATION:Percent complete is 0 to 100', 1;

    IF @PlannedHoursSet = 0
        SET @PlannedHours = @CurrentHours;
    ELSE IF @PlannedHours < 0
        THROW 50004, N'VALIDATION:Planned hours cannot be negative', 1;

    IF @AssigneeIds IS NOT NULL
    BEGIN
        IF ISJSON(@AssigneeIds) <> 1 OR LEFT(LTRIM(@AssigneeIds), 1) <> N'['
            THROW 50004, N'VALIDATION:AssigneeIds must be a JSON array', 1;

        IF EXISTS (
            SELECT 1 FROM OPENJSON(@AssigneeIds) AS j
            WHERE j.[type] <> 2
               OR TRY_CAST(j.[value] AS INT) IS NULL
               OR TRY_CAST(j.[value] AS INT) <= 0
        )
            THROW 50004, N'VALIDATION:AssigneeIds must contain valid integer ids', 1;
    END;

    BEGIN TRAN;

    DECLARE @Locked INT;
    SELECT @Locked = ProjectId FROM app.Project WITH (UPDLOCK, HOLDLOCK) WHERE ProjectId = @ProjectId;

    IF EXISTS (SELECT 1 FROM app.KeyDeliverable
               WHERE ParentKeyDeliverableId = @KeyDeliverableId AND IsDeleted = 0)
    BEGIN
        IF (@StartDate IS NOT NULL
                AND (@CurrentStart IS NULL OR CAST(@StartDate AS DATE) <> CAST(@CurrentStart AS DATE)))
           OR ISNULL(CAST(@Deadline AS DATE), '00010101') <> ISNULL(CAST(@CurrentEnd AS DATE), '00010101')
            THROW 50004, N'VALIDATION:The dates of an item with sub-items come from its sub-items', 1;
        IF ISNULL(@Budget, -1) <> ISNULL(@CurrentBudget, -1)
            THROW 50004, N'VALIDATION:The budget of an item with sub-items comes from its sub-items', 1;
        IF ISNULL(@PercentComplete, -1) <> ISNULL(@CurrentPercent, -1)
            THROW 50004, N'VALIDATION:The progress of an item with sub-items comes from its sub-items', 1;
        IF ISNULL(@PlannedHours, -1) <> ISNULL(@CurrentHours, -1)
            THROW 50004, N'VALIDATION:The planned hours of an item with sub-items come from its sub-items', 1;
        SET @StartDate = @CurrentStart;
        SET @Deadline = @CurrentEnd;
    END
    ELSE IF @IsMilestone = 1
    BEGIN
        -- A milestone is a date: its end is its day, so the row owns that rather than asking the
        -- form to keep two fields equal (ADR-0046). The details sheet shows it as one field, and
        -- CK_KeyDeliverable_Milestone_OneDay still backs the rule.
        SET @StartDate = ISNULL(@StartDate, @CurrentStart);
        IF @StartDate IS NULL
            THROW 50004, N'VALIDATION:A milestone needs a date', 1;
        SET @Deadline = @StartDate;
        -- The end is derived here, after the check at the top of the proc read the one sent, so the
        -- requested-date rule is applied again to the day actually being written.
        IF @Deadline < @RequestedDate
           AND (@CurrentEnd IS NULL OR CAST(@Deadline AS DATE) <> CAST(@CurrentEnd AS DATE))
            THROW 50004, N'VALIDATION:Deadline cannot be before RequestedDate', 1;
    END
    ELSE
    BEGIN
        SET @StartDate = ISNULL(@StartDate, @CurrentStart);
        IF @Deadline < @StartDate
           AND (@CurrentStart IS NULL OR @CurrentEnd IS NULL
                OR CAST(@StartDate AS DATE) <> CAST(@CurrentStart AS DATE)
                OR CAST(@Deadline AS DATE) <> CAST(@CurrentEnd AS DATE))
            THROW 50004, N'VALIDATION:Deadline cannot be before StartDate', 1;
    END;

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT KeyDeliverableId, [ProjectId], [KeyRequirement], [RequestedDate], StartDate, [Deadline],
                [ActualDate], [Priority], [Status], Color, [IsMilestone], Budget, VisibilityScope,
                PercentComplete, PlannedHours,
                StageId, NodeKind, TeamManagerStakeholderId, ReportingFrequency,
                WorkPackageConstraints, WorkPackageAuthorizedAtUtc,
                (SELECT CAST(a.StakeholderId AS NVARCHAR(20)) AS id
                 FROM app.KeyDeliverableAssignee AS a
                 WHERE a.KeyDeliverableId = @KeyDeliverableId
                 FOR JSON PATH) AS Assignees
         FROM app.KeyDeliverable WHERE KeyDeliverableId = @KeyDeliverableId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    IF @WorkPackageSet = 1
    BEGIN
        SET @NodeKind = ISNULL(NULLIF(TRIM(ISNULL(@NodeKind, N'')), N''), N'Deliverable');
        IF @NodeKind NOT IN (N'Stage', N'WorkPackage', N'Product', N'Deliverable')
            THROW 50004, N'VALIDATION:That is not a work breakdown kind', 1;

        IF @StageId IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM app.ProjectStage
                           WHERE StageId = @StageId AND ProjectId = @ProjectId AND IsDeleted = 0)
            THROW 50004, N'VALIDATION:That stage was not found in this project', 1;

        IF @TeamManagerStakeholderId IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM app.Stakeholder
                           WHERE StakeholderId = @TeamManagerStakeholderId
                             AND ProjectId = @ProjectId AND IsDeleted = 0)
            THROW 50004, N'VALIDATION:That team manager was not found in this project', 1;
    END

    UPDATE app.KeyDeliverable SET
        StageId                    = CASE WHEN @WorkPackageSet = 1 THEN @StageId ELSE StageId END,
        NodeKind                   = CASE WHEN @WorkPackageSet = 1 THEN @NodeKind ELSE NodeKind END,
        TeamManagerStakeholderId   = CASE WHEN @WorkPackageSet = 1
                                          THEN @TeamManagerStakeholderId
                                          ELSE TeamManagerStakeholderId END,
        ReportingFrequency         = CASE WHEN @WorkPackageSet = 1
                                          THEN @ReportingFrequency ELSE ReportingFrequency END,
        WorkPackageConstraints     = CASE WHEN @WorkPackageSet = 1
                                          THEN @WorkPackageConstraints
                                          ELSE WorkPackageConstraints END,
        WorkPackageAuthorizedAtUtc = CASE WHEN @WorkPackageSet = 1
                                          THEN @WorkPackageAuthorizedAtUtc
                                          ELSE WorkPackageAuthorizedAtUtc END,
        [ProjectId]     = @ProjectId,
        [KeyRequirement] = @KeyRequirement,
        [RequestedDate] = @RequestedDate,
        StartDate       = @StartDate,
        [Deadline]      = @Deadline,
        [ActualDate]    = @ActualDate,
        [Priority]      = @Priority,
        [Status]        = @Status,
        Color           = @Color,
        Budget          = @Budget,
        PercentComplete = @PercentComplete,
        PlannedHours    = @PlannedHours,
        VisibilityScope = @NextScope,
        UpdatedAtUtc    = SYSUTCDATETIME(),
        UpdatedBy       = @ActorUserId
    WHERE KeyDeliverableId = @KeyDeliverableId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;

    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:KeyDeliverable was modified by someone else', 1;

    -- Replace assignee set atomically: delete old rows, insert validated new ones.
    DELETE FROM app.KeyDeliverableAssignee
    WHERE KeyDeliverableId = @KeyDeliverableId;

    IF @AssigneeIds IS NOT NULL AND LEN(@AssigneeIds) > 2
    BEGIN
        -- Only insert assignees whose active stakeholder belongs to @ProjectId,
        -- preventing cross-project stakeholder injection. DISTINCT because the same id twice is a
        -- set of one, not a key violation: the payload is a caller's list and is not de-duplicated
        -- before it arrives.
        INSERT INTO app.KeyDeliverableAssignee (KeyDeliverableId, StakeholderId, CreatedBy)
        SELECT DISTINCT @KeyDeliverableId, CAST(j.[value] AS INT), @ActorUserId
        FROM OPENJSON(@AssigneeIds) AS j
        WHERE TRY_CAST(j.[value] AS INT) IS NOT NULL
          AND EXISTS (
              SELECT 1 FROM app.Stakeholder AS s
              WHERE s.StakeholderId = CAST(j.[value] AS INT)
                AND s.ProjectId     = @ProjectId
                AND s.IsDeleted     = 0
          );
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.KeyDeliverable', CAST(@KeyDeliverableId AS NVARCHAR(64)), @RowProjectId,
            LEFT(NULLIF(TRIM(@KeyRequirement), N''), 255), @Before,
            (SELECT KeyDeliverableId, [ProjectId], [KeyRequirement], [RequestedDate], StartDate, [Deadline],
                    [ActualDate], [Priority], [Status], Color, [IsMilestone], Budget, VisibilityScope,
                    PercentComplete, PlannedHours,
                    StageId, NodeKind, TeamManagerStakeholderId, ReportingFrequency,
                    WorkPackageConstraints, WorkPackageAuthorizedAtUtc,
                    (SELECT CAST(a.StakeholderId AS NVARCHAR(20)) AS id
                     FROM app.KeyDeliverableAssignee AS a
                     WHERE a.KeyDeliverableId = @KeyDeliverableId
                     FOR JSON PATH) AS Assignees
             FROM app.KeyDeliverable WHERE KeyDeliverableId = @KeyDeliverableId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    EXEC internal.usp_KeyDeliverable_RollUp
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @FromKeyDeliverableId = @KeyDeliverableId;

    EXEC internal.usp_KeyDeliverable_CascadeDependencies
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId;

    EXEC internal.usp_Assignment_SyncProject @ActorUserId = @ActorUserId, @ProjectId = @RowProjectId;

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'key-deliverable', @EntityId = @KeyDeliverableId;

    COMMIT;

    SELECT kd.KeyDeliverableId,
           kd.[ProjectId],
           kd.ParentKeyDeliverableId,
           kd.SortOrder,
           kd.[KeyRequirement],
           kd.[RequestedDate],
           kd.StartDate,
           kd.[Deadline],
           kd.[ActualDate],
           kd.[Priority],
           kd.[Status],
           kd.Color,
           kd.[IsMilestone],
           kd.Budget,
           kd.PercentComplete,
           kd.PlannedHours,
           kd.StageId,
           kd.NodeKind,
           kd.TeamManagerStakeholderId,
           kd.ReportingFrequency,
           kd.WorkPackageConstraints,
           kd.WorkPackageAuthorizedAtUtc,
           kd.Note,
           kd.VisibilityScope,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM app.KeyDeliverable AS ch
                                  WHERE ch.ParentKeyDeliverableId = kd.KeyDeliverableId
                                    AND ch.IsDeleted = 0)
                     THEN 1 ELSE 0 END AS BIT) AS HasChildren,
           kd.CreatedAtUtc,
           kd.UpdatedAtUtc,
           CAST(kd.RowVer AS BIGINT) AS RowVer,
           (
               SELECT STRING_AGG(
                   CAST(LTRIM(RTRIM(CONCAT(ISNULL(s.FirstName,''), N' ', ISNULL(s.LastName,'')))) AS NVARCHAR(MAX)),
                   N', '
               ) WITHIN GROUP (ORDER BY s.FirstName, s.LastName)
               FROM app.KeyDeliverableAssignee AS a
               JOIN app.Stakeholder AS s
                   ON s.StakeholderId = a.StakeholderId AND s.IsDeleted = 0
               WHERE a.KeyDeliverableId = kd.KeyDeliverableId
           ) AS AssigneeNames,
           (
               SELECT CAST(a.StakeholderId AS NVARCHAR(20)) AS id,
                      LTRIM(RTRIM(CONCAT(ISNULL(s.FirstName,''), N' ', ISNULL(s.LastName,'')))) AS name
               FROM app.KeyDeliverableAssignee AS a
               JOIN app.Stakeholder AS s
                   ON s.StakeholderId = a.StakeholderId AND s.IsDeleted = 0
               WHERE a.KeyDeliverableId = kd.KeyDeliverableId
               FOR JSON PATH
           ) AS AssigneesJson
    FROM app.KeyDeliverable AS kd
    WHERE kd.KeyDeliverableId = @KeyDeliverableId;
END;
GO
