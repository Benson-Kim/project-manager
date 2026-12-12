-- usp_DailyActivity_GetById — fetch one active app.DailyActivity row; THROW 50001 when absent/soft-deleted.
-- Row-level access via dbo.usp_Project_AssertAccess: NOT_FOUND (50001) vs FORBIDDEN_ROW (50003);
--   Admin bypass; project-less rows are global (allowed).
-- Returns ActivityStatus, the status option's label (live or retired), with the row.
-- Entity app.DailyActivity (source: tblDailyActivityList). Module: daily-activities (#19).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivity_GetById
    @DailyActivityId INT,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @RowProjectId INT;
    SELECT @RowProjectId = ProjectId FROM app.DailyActivity WHERE DailyActivityId = @DailyActivityId AND IsDeleted = 0;
    IF @@ROWCOUNT = 0
        THROW 50001, N'NOT_FOUND:DailyActivity not found', 1;

    IF @RowProjectId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:DailyActivity not found', 1;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Viewer', @Permission = N'daily-activities:read', @AllowProjectless = 1;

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
    WHERE DailyActivityId = @DailyActivityId AND IsDeleted = 0;
END;
GO
