-- usp_DailyActivity_Create — insert one app.DailyActivity row; audits in-transaction; returns the new row.
-- Row-level access: the target @ProjectId must be accessible (dbo.usp_Project_AssertAccess,
--   FORBIDDEN_ROW 50003; Admin bypass; project-less rows allowed).
-- Dropdown values must be live options of their lists (ADR-0022, VALIDATION 50004): ActivityStatusId
--   ('daily-activity.status', by id), ContactMethod and TaskType (by label, stored as listed).
-- Time is hours with two decimals; the WBS item, board card or budget line it was spent on, whether
--   it is billable and its hourly rate are checked by internal.usp_DailyActivity_AssertTimeLinks.
-- Returns ActivityStatus, the status option's label (live or retired), with the row.
-- Entity app.DailyActivity (source: tblDailyActivityList). Module: database-schema-and-procs (#3).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivity_Create
    @ProjectId INT = NULL,
    @ActivityStatusId INT = NULL,
    @Requester NVARCHAR(255) = NULL,
    @Task NVARCHAR(MAX) = NULL,
    @MyActivity NVARCHAR(MAX) = NULL,
    @ActivityDate DATETIME2 = NULL,
    @Comments NVARCHAR(MAX) = NULL,
    @RequestDate DATETIME2 = NULL,
    @Status NVARCHAR(255) = NULL,
    @CompleteDate DATETIME2 = NULL,
    @ContactMethod NVARCHAR(255) = NULL,
    @TimeSpent DECIMAL(38,10) = NULL,
    @AssignedTo NVARCHAR(255) = NULL,
    @TaskType NVARCHAR(255) = NULL,
    @Progress INT = NULL,
    @KeyDeliverableId INT = NULL,
    @BoardCardId INT = NULL,
    @FinancialLineId INT = NULL,
    @IsBillable BIT = 0,
    @HourlyRateSnapshot DECIMAL(38,10) = NULL,
    @ActorUserId INT,
    @RequesterPersonId INT = NULL,
    @AssignedToPersonId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'daily-activities:create', @AllowProjectless = 1;

    EXEC dbo.usp_LookupList_AssertOption
         @ListKey = N'daily-activity.status', @LookupOptionId = @ActivityStatusId;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'daily-activity.contact-method', @Label = @ContactMethod OUTPUT;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'daily-activity.task-type', @Label = @TaskType OUTPUT;

    IF @CompleteDate < @RequestDate
        THROW 50004, N'VALIDATION:CompleteDate cannot be before RequestDate', 1;

    BEGIN TRAN;

    EXEC internal.usp_DailyActivity_AssertTimeLinks
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @TimeSpent = @TimeSpent, @HourlyRateSnapshot = @HourlyRateSnapshot,
         @KeyDeliverableId = @KeyDeliverableId, @BoardCardId = @BoardCardId,
         @FinancialLineId = @FinancialLineId;

    EXEC internal.usp_Person_AssertPick @PersonId = @RequesterPersonId OUTPUT, @Text = @Requester OUTPUT,
         @ActorUserId = @ActorUserId;
    EXEC internal.usp_Person_AssertPick @PersonId = @AssignedToPersonId OUTPUT, @Text = @AssignedTo OUTPUT,
         @ActorUserId = @ActorUserId;

    INSERT INTO app.DailyActivity ([ProjectId], [ActivityStatusId], [Requester], [RequesterPersonId], [Task], [MyActivity], [ActivityDate], [Comments], [RequestDate], [Status], [CompleteDate], [ContactMethod], [TimeSpent], [AssignedTo], [AssignedToPersonId], [TaskType], [Progress], KeyDeliverableId, BoardCardId, FinancialLineId, IsBillable, HourlyRateSnapshot, CreatedBy)
    VALUES (@ProjectId, @ActivityStatusId, @Requester, @RequesterPersonId, @Task, @MyActivity, @ActivityDate, @Comments, @RequestDate, @Status, @CompleteDate, @ContactMethod, @TimeSpent, @AssignedTo, @AssignedToPersonId, @TaskType, @Progress, @KeyDeliverableId, @BoardCardId, @FinancialLineId, ISNULL(@IsBillable, 0), @HourlyRateSnapshot, @ActorUserId);

    DECLARE @Id INT = SCOPE_IDENTITY();

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'Create', N'app.DailyActivity', CAST(@Id AS NVARCHAR(64)),
            NULLIF(LEFT(LTRIM(RTRIM(COALESCE(@Task, @Requester))), 255), N''),
            (SELECT DailyActivityId, [ProjectId], [ActivityStatusId], [Requester], [RequesterPersonId], [Task], [MyActivity], [ActivityDate], [Comments], [RequestDate], [Status], [CompleteDate], [ContactMethod], [TimeSpent], [AssignedTo], [AssignedToPersonId], [TaskType], [Progress], KeyDeliverableId, BoardCardId, FinancialLineId, IsBillable, HourlyRateSnapshot
             FROM app.DailyActivity WHERE DailyActivityId = @Id
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.DailyActivity', @EntityId = @Id;

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'daily-activity', @EntityId = @Id;

    COMMIT;

    SELECT DailyActivityId,
           [ProjectId],
           [ActivityStatusId],
           (SELECT Label FROM app.LookupOption WHERE LookupOptionId = DailyActivity.ActivityStatusId) AS ActivityStatus,
           [Requester],
           [RequesterPersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = DailyActivity.RequesterPersonId) AS RequesterPersonName,
           [Task],
           [MyActivity],
           [ActivityDate],
           [Comments],
           [RequestDate],
           [Status],
           [CompleteDate],
           [ContactMethod],
           [TimeSpent],
           [AssignedTo],
           [AssignedToPersonId],
           (SELECT p.DisplayName FROM app.Person AS p WHERE p.PersonId = DailyActivity.AssignedToPersonId) AS AssignedToPersonName,
           [TaskType],
           [Progress],
           KeyDeliverableId,
           BoardCardId,
           FinancialLineId,
           IsBillable,
           HourlyRateSnapshot,
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.DailyActivity
    WHERE DailyActivityId = @Id;
END;
GO
