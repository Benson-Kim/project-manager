-- usp_KeyDeliverable_GanttData — the project's work breakdown, which draws the Gantt (checklist
-- row 67, module #9, ADR-0027). Returns every active deliverable of the project, dated or not, with
-- its place in the breakdown (ParentKeyDeliverableId, SortOrder), StartDate and Deadline (the bar),
-- Color, IsMilestone (a date rather than a span, drawn as a diamond — ADR-0046), assignees, and
-- the project window (StartDate/EndDate) for a new item's default dates.
-- Ordered parent by parent; the app builds the tree, numbers it and rolls up nothing itself
-- (the write procs keep parent dates rolled up).
-- @WithProjectRow = 1: a project without items still returns one row (KeyDeliverableId NULL) for
--   the project window. Off by default, so an app from before 032 (another user's desktop install
--   on the same database) never gets a row it cannot read.
-- Stamp orders two reads: the editor keeps the breakdown it has when a page refresh brings an
--   older one than its last save returned. It is the newest RowVer among the project's items,
--   deleted ones included (a delete is an UPDATE, so it moves the stamp too), read before the rows.
--   Every write to an item locks app.Project first, so RowVer order is commit order. Equal stamps
--   mean the same items; a later read with an equal stamp may still bring newer names or project
--   dates, so the editor takes it.
-- PredecessorsJson: the live links whose SUCCESSOR is this row, each with its dependencyId,
--   predecessorId, type, lagDays and rowVer (ADR-0046 decisions 5-10). Every link has exactly one
--   successor, so the whole graph arrives once rather than twice, and the editor reads a link's
--   other end from the row it is drawn on. The stamp also covers app.KeyDeliverableDependency by
--   ProjectId, so linking, retyping or unlinking moves it and a refresh cannot restore stale
--   arrows.
-- RequirementsJson: the solution requirements allocated to the item, in allocation order
--   (ADR-0037), each with its type, reference and the allocation's RowVer. The stamp also
--   covers app.Requirement and app.RequirementDeliverable by ProjectId, so any register edit or
--   allocation change moves it.
--   The reference is the whole path from ufn_Requirement_AncestorPath (ADR-0048), not a number:
--   the WBS and the Gantt are a second surface rendering a register reference, so an allocated
--   sub-requirement has to read FR-1.2 here exactly as it does in the register. Composing it from
--   the type and the number is what would have made the two disagree.
--   Each also carries its parentId, so the views nest allocated sub-requirements under an
--   allocated parent and derive progress from the met ticks, and its planning fields (ADR-0052):
--   moscow, criteria, estimateDays, ownerId, ownerName.
-- Budget and Note (ADR-0052): the item's own; a parent's budget is its sub-items' sum, derived in
--   the app (schemas/wbs.ts) as the dates are rolled up here.
-- Schedule truth (migration 131): each item's PercentComplete (stated; NULL on an item with
--   sub-items, whose stored roll-up may count ones this reader may not see; its dates leave those
--   out, by dbo.ufn_KeyDeliverable_DatesFor) and PlannedHours; the project's ProgressRollupMode, WorkingDaysMode
--   and WorkweekMask on every row; and, on the first row only, HolidaysJson: the statutory holidays
--   the working calendar skips, as a JSON array of YYYY-MM-DD strings from a year before the plan's
--   first start, at most 4000. NULL in 'Calendar' mode, which reads no holidays.
-- Row-level access: the project must be accessible (dbo.usp_Project_AssertAccess,
--   FORBIDDEN_ROW 50003; Admin bypass).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_KeyDeliverable_GanttData
    @ProjectId      INT,
    @ActorUserId    INT,
    @WithProjectRow BIT = 0
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:Project not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'key-deliverables:read';

    DECLARE @ActorRole NVARCHAR(50);
    EXEC dbo.usp_User_GetActorRole @UserId = @ActorUserId, @Role = @ActorRole OUTPUT;
    DECLARE @CanReadRequirements BIT =
        ISNULL((SELECT CanRead FROM dbo.ufn_Permission_CanRead(@ActorRole, @ActorUserId, @ProjectId, N'requirements')), 0);

    DECLARE @Stamp BIGINT =
        ISNULL((SELECT MAX(CAST(RowVer AS BIGINT)) FROM app.KeyDeliverable WHERE ProjectId = @ProjectId), 0);
    DECLARE @RequirementStamp BIGINT =
        ISNULL((SELECT MAX(CAST(RowVer AS BIGINT)) FROM app.Requirement WHERE ProjectId = @ProjectId), 0);
    DECLARE @AllocationStamp BIGINT =
        ISNULL((SELECT MAX(CAST(RowVer AS BIGINT)) FROM app.RequirementDeliverable WHERE ProjectId = @ProjectId), 0);
    DECLARE @DependencyStamp BIGINT =
        ISNULL((SELECT MAX(CAST(RowVer AS BIGINT)) FROM app.KeyDeliverableDependency WHERE ProjectId = @ProjectId), 0);
    IF @RequirementStamp > @Stamp SET @Stamp = @RequirementStamp;
    IF @AllocationStamp > @Stamp SET @Stamp = @AllocationStamp;
    IF @DependencyStamp > @Stamp SET @Stamp = @DependencyStamp;

    DECLARE @HolidaysJson NVARCHAR(MAX) = NULL;
    IF EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @ProjectId AND WorkingDaysMode <> 'Calendar')
    BEGIN
        DECLARE @HolidaysFrom DATE = DATEADD(YEAR, -1, COALESCE(
            (SELECT CAST(MIN(StartDate) AS DATE) FROM app.KeyDeliverable
             WHERE ProjectId = @ProjectId AND IsDeleted = 0),
            (SELECT CAST([StartDate] AS DATE) FROM app.Project WHERE ProjectId = @ProjectId),
            CAST('19010101' AS DATE)));
        SELECT @HolidaysJson = N'[' + STRING_AGG(CAST(N'"' + CONVERT(NCHAR(10), h.[Date], 23) + N'"' AS NVARCHAR(MAX)), N',')
                                      WITHIN GROUP (ORDER BY h.[Date]) + N']'
        FROM (SELECT TOP (4000) [Date]
              FROM app.NonWorkingDay
              WHERE DayKind = N'holiday' AND IsDeleted = 0 AND [Date] >= @HolidaysFrom
              ORDER BY [Date]) AS h;
    END;

    SELECT kd.KeyDeliverableId,
           kd.ProjectId,
           kd.ParentKeyDeliverableId,
           kd.SortOrder,
           kd.[KeyRequirement],
           kd.[RequestedDate],
           dt.StartDate,
           dt.[Deadline],
           kd.[ActualDate],
           kd.[Priority],
           kd.[Status],
           kd.Color,
           kd.[IsMilestone],
           kd.Budget,
           CASE WHEN NOT EXISTS (SELECT 1 FROM app.KeyDeliverable AS ch
                                 WHERE ch.ParentKeyDeliverableId = kd.KeyDeliverableId AND ch.IsDeleted = 0)
                THEN kd.PercentComplete END AS PercentComplete,
           kd.PlannedHours,
           kd.StageId,
           kd.NodeKind,
           kd.TeamManagerStakeholderId,
           kd.ReportingFrequency,
           kd.WorkPackageConstraints,
           kd.WorkPackageAuthorizedAtUtc,
           kd.Note,
           kd.VisibilityScope,
           kd.CreatedAtUtc,
           p.[StartDate] AS ProjectStartDate,
           p.[EndDate]   AS ProjectEndDate,
           p.ProgressRollupMode,
           p.WorkingDaysMode,
           p.WorkweekMask,
           CASE WHEN ROW_NUMBER() OVER (ORDER BY kd.ParentKeyDeliverableId, kd.SortOrder, kd.KeyDeliverableId) = 1
                THEN @HolidaysJson END AS HolidaysJson,
           @Stamp        AS Stamp,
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
           ) AS AssigneesJson,
           (
               SELECT r.RequirementId          AS id,
                      r.RequirementType         AS [type],
                      ap.Ref                    AS ref,
                      r.Requirement             AS requirement,
                      r.IsMet                   AS isMet,
                      r.ParentRequirementId     AS parentId,
                      r.[MoSCoW]                AS moscow,
                      r.AcceptanceCriteria      AS criteria,
                      r.EstimateDays            AS estimateDays,
                      r.OwnerStakeholderId      AS ownerId,
                      NULLIF(LTRIM(RTRIM(CONCAT(ISNULL(os.FirstName, N''), N' ', ISNULL(os.LastName, N'')))), N'')
                                                AS ownerName,
                      d.SortOrder               AS sortOrder,
                      CAST(r.RowVer AS BIGINT)  AS rowVer,
                      CAST(d.RowVer AS BIGINT)  AS placeRowVer
               FROM app.RequirementDeliverable AS d
               JOIN app.Requirement AS r
                   ON r.RequirementId = d.RequirementId AND r.IsDeleted = 0 AND d.LinkStatus <> 'Retired'
               CROSS APPLY dbo.ufn_Requirement_AncestorPath(r.RequirementId) AS ap
               LEFT JOIN app.Stakeholder AS os
                   ON os.StakeholderId = r.OwnerStakeholderId AND os.IsDeleted = 0
               WHERE d.KeyDeliverableId = kd.KeyDeliverableId
                 AND @CanReadRequirements = 1
               ORDER BY d.SortOrder, r.RequirementId
               FOR JSON PATH, INCLUDE_NULL_VALUES
           ) AS RequirementsJson,
           (
               SELECT dep.DependencyId            AS id,
                      dep.PredecessorId           AS predecessorId,
                      dep.DependencyType          AS [type],
                      dep.LagDays                 AS lagDays,
                      CAST(dep.RowVer AS BIGINT)  AS rowVer
               FROM app.KeyDeliverableDependency AS dep
               JOIN app.KeyDeliverable AS pred
                   ON pred.KeyDeliverableId = dep.PredecessorId AND pred.IsDeleted = 0
               CROSS APPLY dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, pred.ProjectId, pred.VisibilityScope) pvis
               WHERE dep.SuccessorId = kd.KeyDeliverableId
                 AND dep.IsDeleted = 0
                 AND pvis.CanSee = 1
               ORDER BY dep.DependencyId
               FOR JSON PATH
           ) AS PredecessorsJson
    FROM app.Project AS p
    LEFT JOIN app.KeyDeliverable AS kd
        ON kd.ProjectId = p.ProjectId AND kd.IsDeleted = 0
       AND EXISTS (
           SELECT 1
           FROM dbo.ufn_Visibility_CanSee(@ActorRole, @ActorUserId, kd.ProjectId, kd.VisibilityScope) vis
           WHERE vis.CanSee = 1
       )
    OUTER APPLY dbo.ufn_KeyDeliverable_DatesFor(@ActorRole, @ActorUserId, kd.ProjectId, kd.KeyDeliverableId,
                                                kd.StartDate, kd.[Deadline], 0) AS dt
    WHERE p.ProjectId = @ProjectId
      AND (kd.KeyDeliverableId IS NOT NULL OR @WithProjectRow = 1)
    ORDER BY kd.ParentKeyDeliverableId, kd.SortOrder, kd.KeyDeliverableId;
END;
GO
