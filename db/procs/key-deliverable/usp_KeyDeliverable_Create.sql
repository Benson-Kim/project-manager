-- usp_KeyDeliverable_Create — insert one app.KeyDeliverable row + assignees;
-- audits in-transaction; returns the new row with comma-separated assignee names.
-- Row-level access: the target @ProjectId must be accessible (dbo.usp_Project_AssertAccess,
--   FORBIDDEN_ROW 50003; Admin bypass).
-- Priority and Status must be live options of 'key-deliverable.priority' / 'key-deliverable.status'
--   (ADR-0022, VALIDATION 50004) and are stored as listed.
-- Work breakdown (ADR-0027): the item goes under @ParentKeyDeliverableId (NULL = top level), right
--   after the sibling @AfterKeyDeliverableId, or last. usp_KeyDeliverable_AssertPlacement checks the
--   parent; the project row is locked first so concurrent structure changes queue up. The new item
--   has no sub-items, so its own dates stand; its parents' dates are rolled up.
--   @StartDate is required by the app; when it is missing (a caller from before migration 032)
--   it defaults to where that version started the bar: RequestedDate, else today, never after
--   the deadline. @Color is a palette key or NULL (take the parent's colour).
--   @IsMilestone = 1 creates a date rather than a span (ADR-0046): both ends must already be the
--   same day, so a caller from before migration 043 (which never sends it) is unaffected.
--   @Budget (ADR-0052) is optional and >= 0; a new item has no sub-items, so its own budget stands.
--   @ExportUid is the key a transfer file gave the row; NULL takes a fresh one. It is written here only.
--   @PercentComplete (0 to 100) and @PlannedHours (>= 0) are optional (migration 131); a new item has
--   no sub-items, so its own values stand, and its parents' progress is rolled up.
-- Entity app.KeyDeliverable (source: tblKeyRequirementsDeliverable). Module: key-deliverables (#9).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_KeyDeliverable_Create
    @ProjectId              INT           = NULL,
    @KeyRequirement         NVARCHAR(MAX) = NULL,
    @RequestedDate          DATETIME2     = NULL,
    @StartDate              DATETIME2     = NULL,
    @Deadline               DATETIME2     = NULL,
    @ActualDate             DATETIME2     = NULL,
    @AssigneeIds            NVARCHAR(MAX) = NULL,   -- JSON array e.g. '[1,2,3]' or NULL
    @Priority               NVARCHAR(255) = NULL,
    @Status                 NVARCHAR(255) = NULL,
    @Color                  VARCHAR(10)   = NULL,
    @ParentKeyDeliverableId INT           = NULL,
    @AfterKeyDeliverableId  INT           = NULL,
    @IsMilestone            BIT           = 0,
    @Budget                  DECIMAL(19, 2) = NULL,
    @PercentComplete         DECIMAL(5, 2)  = NULL,
    @PlannedHours            DECIMAL(9, 2)  = NULL,
    @ExportUid               UNIQUEIDENTIFIER = NULL,
    @VisibilityScope         VARCHAR(10)    = NULL,
    -- Work package fields (migration 117). All optional: a plan that knows nothing of stages
    -- leaves them NULL and behaves exactly as before.
    @StageId                   INT           = NULL,
    @NodeKind                  NVARCHAR(20)  = NULL,
    @TeamManagerStakeholderId  INT           = NULL,
    @ReportingFrequency        NVARCHAR(50)  = NULL,
    @WorkPackageConstraints    NVARCHAR(MAX) = NULL,
    @WorkPackageAuthorizedAtUtc DATETIME2    = NULL,
    @ActorUserId             INT,
    @Today                   DATE          = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    SET @VisibilityScope = COALESCE(NULLIF(LTRIM(RTRIM(@VisibilityScope)), ''), 'Shared');
    IF @VisibilityScope NOT IN ('Internal', 'Shared')
        THROW 50004, N'VALIDATION:VisibilityScope must be Internal or Shared', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Manager', @Permission = N'key-deliverables:create', @AllowProjectless = 0;

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    IF @VisibilityScope = 'Internal'
       AND @ActorRole <> N'Admin'
       AND EXISTS (
           SELECT 1
           FROM app.ProjectAssignee pa
           WHERE pa.ProjectId = @ProjectId
             AND pa.UserId = @ActorUserId
             AND pa.IsDeleted = 0
             AND pa.IsExternal = 1
       )
        THROW 50003, N'FORBIDDEN_ROW:External members cannot mark items internal', 1;

    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'key-deliverable.priority', @Label = @Priority OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'key-deliverable.status', @Label = @Status OUTPUT;

    IF @Deadline < @RequestedDate
        THROW 50004, N'VALIDATION:Deadline cannot be before RequestedDate', 1;

    IF @StartDate IS NULL
    BEGIN
        DECLARE @UtcNow DATETIME2 = SYSUTCDATETIME();
        DECLARE @SafeToday DATE =
            CASE WHEN @Today BETWEEN CAST(DATEADD(HOUR, -14, @UtcNow) AS DATE)
                                 AND CAST(DATEADD(HOUR, 14, @UtcNow) AS DATE)
                 THEN @Today ELSE CAST(@UtcNow AS DATE) END;
        SET @StartDate = ISNULL(@RequestedDate, CAST(@SafeToday AS DATETIME2));
        IF @StartDate > @Deadline SET @StartDate = @Deadline;
    END;

    IF @Deadline < @StartDate
        THROW 50004, N'VALIDATION:Deadline cannot be before StartDate', 1;

    -- A milestone is created as the date it already is; this proc never reinterprets the caller's
    -- dates into one, so a span sent with @IsMilestone = 1 is a mistake worth reporting.
    IF @IsMilestone = 1
       AND (@StartDate IS NULL OR @Deadline IS NULL
            OR CAST(@Deadline AS DATE) <> CAST(@StartDate AS DATE))
        THROW 50004, N'VALIDATION:A milestone spans one day', 1;

    IF @Color IS NOT NULL AND @Color NOT IN ('red', 'orange', 'yellow', 'green', 'blue', 'purple', 'gray')
        THROW 50004, N'VALIDATION:Unknown colour', 1;

    IF @Budget < 0
        THROW 50004, N'VALIDATION:A budget cannot be negative', 1;
    IF @PercentComplete < 0 OR @PercentComplete > 100
        THROW 50004, N'VALIDATION:Percent complete is 0 to 100', 1;
    IF @PlannedHours < 0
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

    IF @ParentKeyDeliverableId IS NOT NULL
       AND EXISTS (
           SELECT 1
           FROM app.KeyDeliverable p
           CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, p.VisibilityScope) pvis
           WHERE p.KeyDeliverableId = @ParentKeyDeliverableId AND p.ProjectId = @ProjectId AND p.IsDeleted = 0
             AND pvis.CanSee = 0
       )
        THROW 50001, N'NOT_FOUND:Parent KeyDeliverable not found', 1;

    EXEC dbo.usp_KeyDeliverable_AssertPlacement
         @ProjectId = @ProjectId, @ParentKeyDeliverableId = @ParentKeyDeliverableId;

    DECLARE @SortOrder INT;
    IF @AfterKeyDeliverableId IS NOT NULL
    BEGIN
        SELECT @SortOrder = SortOrder + 1
        FROM app.KeyDeliverable kd
        CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, @ProjectId, kd.VisibilityScope) avis
        WHERE kd.KeyDeliverableId = @AfterKeyDeliverableId AND kd.ProjectId = @ProjectId AND kd.IsDeleted = 0
          AND avis.CanSee = 1
          AND (kd.ParentKeyDeliverableId = @ParentKeyDeliverableId
               OR (kd.ParentKeyDeliverableId IS NULL AND @ParentKeyDeliverableId IS NULL));
        IF @SortOrder IS NULL
            THROW 50004, N'VALIDATION:The item to insert after is not a sibling', 1;

        UPDATE app.KeyDeliverable SET SortOrder = SortOrder + 1
        WHERE ProjectId = @ProjectId AND IsDeleted = 0 AND SortOrder >= @SortOrder
          AND (ParentKeyDeliverableId = @ParentKeyDeliverableId
               OR (ParentKeyDeliverableId IS NULL AND @ParentKeyDeliverableId IS NULL));
    END
    ELSE
        SELECT @SortOrder = ISNULL(MAX(SortOrder), 0) + 1
        FROM app.KeyDeliverable
        WHERE ProjectId = @ProjectId AND IsDeleted = 0
          AND (ParentKeyDeliverableId = @ParentKeyDeliverableId
               OR (ParentKeyDeliverableId IS NULL AND @ParentKeyDeliverableId IS NULL));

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

    INSERT INTO app.KeyDeliverable
        ([ProjectId], ParentKeyDeliverableId, SortOrder, [KeyRequirement], [RequestedDate], StartDate,
         [Deadline], [ActualDate], [Priority], [Status], Color, [IsMilestone], Budget,
         PercentComplete, PlannedHours,
         StageId, NodeKind, TeamManagerStakeholderId, ReportingFrequency, WorkPackageConstraints,
         WorkPackageAuthorizedAtUtc,
         ExportUid, VisibilityScope, CreatedBy)
    VALUES
        (@ProjectId, @ParentKeyDeliverableId, @SortOrder, @KeyRequirement, @RequestedDate, @StartDate,
         @Deadline, @ActualDate, @Priority, @Status, @Color, @IsMilestone, @Budget,
         @PercentComplete, @PlannedHours,
         @StageId, @NodeKind, @TeamManagerStakeholderId, @ReportingFrequency,
         @WorkPackageConstraints, @WorkPackageAuthorizedAtUtc,
         ISNULL(@ExportUid, NEWID()), @VisibilityScope, @ActorUserId);

    DECLARE @Id INT = SCOPE_IDENTITY();

    -- Insert assignees validated to belong to @ProjectId (prevents cross-project injection).
    IF @AssigneeIds IS NOT NULL AND LEN(@AssigneeIds) > 2
    BEGIN
        INSERT INTO app.KeyDeliverableAssignee (KeyDeliverableId, StakeholderId, CreatedBy)
        -- DISTINCT, not NOT EXISTS: the subquery reads the table as of statement start, so it
        -- never saw a repeat inside one payload, and @Id is a fresh identity it could never match.
        SELECT DISTINCT @Id, CAST(j.[value] AS INT), @ActorUserId
        FROM OPENJSON(@AssigneeIds) AS j
        WHERE TRY_CAST(j.[value] AS INT) IS NOT NULL
          AND EXISTS (
              SELECT 1 FROM app.Stakeholder AS s
              WHERE s.StakeholderId = CAST(j.[value] AS INT)
                AND s.ProjectId     = @ProjectId
                AND s.IsDeleted     = 0
          );
    END;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, ProjectId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, N'Create', N'app.KeyDeliverable', CAST(@Id AS NVARCHAR(64)), @ProjectId,
            LEFT(NULLIF(TRIM(@KeyRequirement), N''), 255),
            (SELECT KeyDeliverableId, [ProjectId], ParentKeyDeliverableId, SortOrder, [KeyRequirement],
                    [RequestedDate], StartDate, [Deadline], [ActualDate], [Priority], [Status], Color,
                    [IsMilestone],
                    Budget, PercentComplete, PlannedHours, ExportUid, VisibilityScope,
                    StageId, NodeKind, TeamManagerStakeholderId, ReportingFrequency,
                    WorkPackageConstraints, WorkPackageAuthorizedAtUtc,
                    (SELECT CAST(a.StakeholderId AS NVARCHAR(20)) AS id
                     FROM app.KeyDeliverableAssignee AS a
                     WHERE a.KeyDeliverableId = @Id
                     FOR JSON PATH) AS Assignees
             FROM app.KeyDeliverable WHERE KeyDeliverableId = @Id
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    EXEC internal.usp_KeyDeliverable_RollUp
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId, @FromKeyDeliverableId = @Id;

    EXEC internal.usp_KeyDeliverable_CascadeDependencies
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId;

    EXEC internal.usp_Assignment_SyncProject @ActorUserId = @ActorUserId, @ProjectId = @ProjectId;

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'key-deliverable', @EntityId = @Id;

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
           CAST(0 AS BIT) AS HasChildren,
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
    WHERE kd.KeyDeliverableId = @Id;
END;
GO
