-- usp_Assignment_SyncRecord — bring one record's assignment rows in line with the record, from
-- inside the writer's transaction: reads who the record names (dbo.ufn_Assignment_Source) and
-- hands the full list to internal.usp_Assignment_Set. A deleted record, or one that names nobody
-- in the directory, ends with no rows.
-- Every register writer calls this once per record it creates, changes, deletes or restores, so
-- the derivation lives in one function and each writer adds one line.
-- Internal: after the writer's own access check; it refuses to run outside a transaction.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE internal.usp_Assignment_SyncRecord
    @ActorUserId INT,
    @EntityName  NVARCHAR(100),
    @EntityId    INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @@TRANCOUNT = 0
        THROW 50004, N'VALIDATION:Assignments are set inside the save of their record', 1;

    -- What the index still holds is who the record was assigned to before this save.
    DECLARE @Previous INT =
        (SELECT TOP (1) PersonId FROM app.Assignment WITH (UPDLOCK)
         WHERE EntityName = @EntityName AND EntityId = @EntityId AND IsDeleted = 0);

    DECLARE @Rows TABLE (
        PersonId      INT            NOT NULL PRIMARY KEY,
        ProjectId     INT            NULL,
        WorkTitle     NVARCHAR(300)  NULL,
        DueDate       DATE           NULL,
        [Status]      NVARCHAR(20)   NULL,
        EffortHours   DECIMAL(9, 2)  NULL,
        AllocationPct DECIMAL(5, 2)  NULL
    );
    INSERT INTO @Rows (PersonId, ProjectId, WorkTitle, DueDate, [Status], EffortHours, AllocationPct)
    SELECT s.PersonId, MAX(s.ProjectId), MAX(s.WorkTitle), MAX(s.DueDate), MAX(s.[Status]),
           SUM(s.EffortHours), MAX(s.AllocationPct)
    FROM dbo.ufn_Assignment_Source(@EntityName, @EntityId, NULL) AS s
    WHERE s.PersonId IS NOT NULL
    GROUP BY s.PersonId;

    DECLARE @ProjectId INT, @WorkTitle NVARCHAR(300), @DueDate DATE, @Status NVARCHAR(20),
            @EffortHours DECIMAL(9, 2);
    SELECT TOP (1) @ProjectId = ProjectId, @WorkTitle = WorkTitle, @DueDate = DueDate,
                   @Status = [Status], @EffortHours = EffortHours
    FROM @Rows ORDER BY PersonId;

    IF @WorkTitle IS NULL
        SELECT TOP (1) @ProjectId = ProjectId, @WorkTitle = WorkTitle
        FROM app.Assignment
        WHERE EntityName = @EntityName AND EntityId = @EntityId AND IsDeleted = 0;

    DECLARE @PersonIds NVARCHAR(MAX) =
        N'[' + ISNULL((SELECT STRING_AGG(CAST(PersonId AS NVARCHAR(MAX)), N',') FROM @Rows), N'') + N']';
    DECLARE @Shares NVARCHAR(MAX) =
        (SELECT PersonId AS personId, EffortHours AS effortHours, AllocationPct AS allocationPct
         FROM @Rows FOR JSON PATH);

    EXEC internal.usp_Assignment_Set
         @ActorUserId = @ActorUserId, @ProjectId = @ProjectId, @EntityName = @EntityName,
         @EntityId = @EntityId, @PersonIds = @PersonIds, @WorkTitle = @WorkTitle,
         @DueDate = @DueDate, @Status = @Status, @EffortHours = @EffortHours, @Shares = @Shares;

    IF @EntityName IN (N'app.ChecklistItem', N'app.BoardCard', N'app.DailyActivity')
        EXEC internal.usp_TodoItem_FollowSource
             @ActorUserId = @ActorUserId, @EntityName = @EntityName, @EntityId = @EntityId,
             @PreviousPersonId = @Previous;
END;
GO
