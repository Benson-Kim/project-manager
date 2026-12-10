-- usp_DailyActivity_Update — full-row update with rowversion concurrency (50002 CONFLICT) + in-transaction audit.
-- Row-level access: the row's project must be accessible (dbo.usp_Project_AssertAccess,
--   FORBIDDEN_ROW 50003; Admin bypass; project-less rows allowed). Unlike the other project-scoped
--   entities, an activity can move: the datasheet's Project column is editable
--   daily-activity column spec), so a different @ProjectId needs Contributor on that project too
--   (or none: the project-less shared space) — the same rule as creating it there.
-- Dropdown values must be live options of their lists, or unchanged (VALIDATION 50004):
--   ActivityStatusId ('daily-activity.status', by id), ContactMethod and TaskType (by label).
-- A move also moves the activity's attachments to the new project's quota bucket.
--   With @QuotaBytes set, their bytes must fit there (QUOTA_EXCEEDED 50006), checked under the
--   destination's quota lock after the row's, the order usp_DailyActivity_AddFile takes them in.
--   NULL (an app from before this check) moves them unchecked.
-- Pictures pasted into the comments (IsInline = 1) whose link is no longer in @Comments are
--   removed and audited, freeing their quota; uploaded attachments are never touched.
-- Returns ActivityStatus, the status option's label (live or retired), with the row.
-- Entity app.DailyActivity (source: tblDailyActivityList). Module: database-schema-and-procs (#3).
-- Dates in order (VALIDATION 50004) only when one of the pair changes: a record saved with them
--   inverted before the rule existed can still be edited without rewriting its history.
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivity_Update
    @DailyActivityId INT,
    @ProjectId INT,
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
    @TimeSpent INT = NULL,
    @AssignedTo NVARCHAR(255) = NULL,
    @TaskType NVARCHAR(255) = NULL,
    @Progress INT = NULL,
    @QuotaBytes BIGINT = NULL,
    @RowVer BIGINT,
    @ActorUserId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @CurrentVer BIGINT, @RowProjectId INT, @CurrentStatusId INT,
            @CurrentContactMethod NVARCHAR(255), @CurrentTaskType NVARCHAR(255),
            @CurrentRequestDate DATETIME2, @CurrentCompleteDate DATETIME2;
    SELECT @CurrentVer = CAST(RowVer AS BIGINT), @RowProjectId = ProjectId,
           @CurrentStatusId = ActivityStatusId, @CurrentContactMethod = ContactMethod,
           @CurrentTaskType = TaskType,
           @CurrentRequestDate = RequestDate, @CurrentCompleteDate = CompleteDate
    FROM app.DailyActivity WITH (UPDLOCK, HOLDLOCK)
    WHERE DailyActivityId = @DailyActivityId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:DailyActivity not found', 1;

    IF @RowProjectId IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0)
        THROW 50001, N'NOT_FOUND:DailyActivity not found', 1;

    -- Moving the activity (NULL-safe "differs"; IS DISTINCT FROM needs SQL Server 2022).
    DECLARE @IsMoving BIT =
        CASE WHEN (@ProjectId <> @RowProjectId)
               OR (@ProjectId IS NULL AND @RowProjectId IS NOT NULL)
               OR (@ProjectId IS NOT NULL AND @RowProjectId IS NULL)
             THEN 1 ELSE 0 END;

    IF @IsMoving = 0
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Contributor', @Permission = N'daily-activities:update', @AllowProjectless = 1;
    ELSE
    BEGIN
        -- Leaving a project (including unlinking to the shared space) carries delete weight so a
        -- Contributor cannot exfiltrate confidential project attachments to ProjectId = NULL.
        -- Linking a project-less activity into a project needs only Contributor + create on destination.
        IF @RowProjectId IS NOT NULL
            EXEC dbo.usp_Project_AssertAccess
                 @ProjectId = @RowProjectId, @ActorUserId = @ActorUserId,
                 @MinLevel = N'Manager', @Permission = N'daily-activities:delete', @AllowProjectless = 1;
        EXEC dbo.usp_Project_AssertAccess
             @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Contributor', @Permission = N'daily-activities:create', @AllowProjectless = 1;
    END;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:DailyActivity was modified by someone else', 1;

    EXEC dbo.usp_LookupList_AssertOption
         @ListKey = N'daily-activity.status', @LookupOptionId = @ActivityStatusId,
         @CurrentOptionId = @CurrentStatusId;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'daily-activity.contact-method', @Label = @ContactMethod OUTPUT,
         @CurrentLabel = @CurrentContactMethod;
    EXEC dbo.usp_LookupList_AssertLabel
         @ListKey = N'daily-activity.task-type', @Label = @TaskType OUTPUT,
         @CurrentLabel = @CurrentTaskType;

    IF @CompleteDate < @RequestDate
       AND (@CurrentRequestDate IS NULL OR @CurrentCompleteDate IS NULL
            OR CAST(@RequestDate AS DATE) <> CAST(@CurrentRequestDate AS DATE)
            OR CAST(@CompleteDate AS DATE) <> CAST(@CurrentCompleteDate AS DATE))
        THROW 50004, N'VALIDATION:CompleteDate cannot be before RequestDate', 1;

    DELETE FROM app.DailyActivityCell
    WHERE DailyActivityId = @DailyActivityId AND (@ProjectId IS NULL OR ProjectId <> @ProjectId);

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT DailyActivityId, [ProjectId], [ActivityStatusId], [Requester], [Task], [MyActivity], [ActivityDate], [Comments], [RequestDate], [Status], [CompleteDate], [ContactMethod], [TimeSpent], [AssignedTo], [TaskType], [Progress]
         FROM app.DailyActivity WHERE DailyActivityId = @DailyActivityId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);

    UPDATE app.DailyActivity SET
        [ProjectId] = @ProjectId,
        [ActivityStatusId] = @ActivityStatusId,
        [Requester] = @Requester,
        [Task] = @Task,
        [MyActivity] = @MyActivity,
        [ActivityDate] = @ActivityDate,
        [Comments] = @Comments,
        [RequestDate] = @RequestDate,
        -- [Status] is a legacy free-text column from tblDailyActivityList; new records use
        -- ActivityStatusId (FK). The column is intentionally excluded from UPDATE to preserve
        -- migrated Access data on first edit. It remains readable via GetById/List.
        [CompleteDate] = @CompleteDate,
        [ContactMethod] = @ContactMethod,
        [TimeSpent] = @TimeSpent,
        [AssignedTo] = @AssignedTo,
        [TaskType] = @TaskType,
        [Progress] = @Progress,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE DailyActivityId = @DailyActivityId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.DailyActivity WHERE DailyActivityId = @DailyActivityId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:DailyActivity not found', 1;
        THROW 50002, N'CONFLICT:DailyActivity was modified by someone else', 1;
    END

    -- Prune removed inline pictures BEFORE quota check & ProjectId move so freed bytes do not
    -- charge the destination project and Delete audits preserve the original ProjectId.
    DECLARE @Unshown TABLE (FileAttachmentId INT PRIMARY KEY);
    UPDATE f SET
        IsDeleted    = 1,
        DeletedAtUtc = SYSUTCDATETIME(),
        DeletedBy    = @ActorUserId
    OUTPUT inserted.FileAttachmentId INTO @Unshown
    FROM app.FileAttachment f
    JOIN app.DailyActivityFile l ON l.FileAttachmentId = f.FileAttachmentId
    WHERE l.DailyActivityId = @DailyActivityId AND l.IsInline = 1 AND f.IsDeleted = 0
      AND CHARINDEX(N'/api/files/' + CAST(f.FileAttachmentId AS NVARCHAR(12)) + N'?owner=daily-activity',
                    ISNULL(@Comments, N'')) = 0;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson)
    SELECT @ActorUserId, N'Delete', N'app.FileAttachment', CAST(r.FileAttachmentId AS NVARCHAR(64)),
           (SELECT f.FileAttachmentId, @DailyActivityId AS DailyActivityId, f.ProjectId, f.FileName,
                   f.ContentType, f.SizeBytes, f.Sha256, CAST(1 AS BIT) AS IsInline
            FROM app.FileAttachment f WHERE f.FileAttachmentId = r.FileAttachmentId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER)
    FROM @Unshown r;

    -- Its remaining live attachments move with it: their ProjectId is the quota bucket (ADR-0026 §2).
    DECLARE @MovingBytes BIGINT =
        (SELECT SUM(f.SizeBytes)
         FROM app.FileAttachment f
         JOIN app.DailyActivityFile l ON l.FileAttachmentId = f.FileAttachmentId
         WHERE l.DailyActivityId = @DailyActivityId AND f.IsDeleted = 0
           AND f.SizeBytes > 0
           AND (f.ProjectId <> @ProjectId
                OR (f.ProjectId IS NULL AND @ProjectId IS NOT NULL)
                OR (f.ProjectId IS NOT NULL AND @ProjectId IS NULL)));
    IF @MovingBytes > 0
    BEGIN
        IF @QuotaBytes IS NULL OR @QuotaBytes <= 0
            THROW 50004, N'VALIDATION:A positive attachment quota is required to move attachments', 1;

        DECLARE @Lock INT;
        IF @ProjectId IS NOT NULL
        BEGIN
            DECLARE @Bucket NVARCHAR(64) = N'file-quota:' + CAST(@ProjectId AS NVARCHAR(12));
            EXEC @Lock = sp_getapplock @Resource = @Bucket, @LockMode = 'Exclusive',
                                       @LockOwner = 'Transaction', @LockTimeout = 15000;
            IF @Lock < 0
                THROW 50999, N'INTERNAL:The attachment quota is busy', 1;

            DECLARE @Used BIGINT =
                ISNULL((SELECT SUM(SizeBytes) FROM app.FileAttachment
                        WHERE IsDeleted = 0 AND ProjectId = @ProjectId), 0);
            IF @Used + @MovingBytes > @QuotaBytes
                THROW 50006, N'QUOTA_EXCEEDED:The project has no room for this activity''s attachments', 1;
        END
        ELSE
        BEGIN
            -- Unlinking charges each original uploader's (CreatedBy) project-less quota bucket,
            -- never the mover's; lock distinct creators in ascending UserId order to prevent deadlocks.
            DECLARE @CreatorMoves TABLE (
                CreatedBy INT    NOT NULL PRIMARY KEY,
                MoveBytes BIGINT NOT NULL
            );
            INSERT INTO @CreatorMoves (CreatedBy, MoveBytes)
            SELECT f.CreatedBy, SUM(f.SizeBytes)
            FROM app.FileAttachment f
            JOIN app.DailyActivityFile l ON l.FileAttachmentId = f.FileAttachmentId
            WHERE l.DailyActivityId = @DailyActivityId AND f.IsDeleted = 0
              AND f.SizeBytes > 0
              AND f.ProjectId IS NOT NULL
            GROUP BY f.CreatedBy
            ORDER BY f.CreatedBy ASC;

            DECLARE @CreatorId INT = NULL,
                    @CreatorMovingBytes BIGINT,
                    @CreatorBucket NVARCHAR(64),
                    @CreatorUsed BIGINT;
            WHILE 1 = 1
            BEGIN
                SET @CreatorMovingBytes = NULL;
                SELECT TOP (1) @CreatorId = CreatedBy, @CreatorMovingBytes = MoveBytes
                FROM @CreatorMoves
                WHERE @CreatorId IS NULL OR CreatedBy > @CreatorId
                ORDER BY CreatedBy ASC;
                IF @CreatorMovingBytes IS NULL BREAK;

                SET @CreatorBucket = N'file-quota:user:' + CAST(@CreatorId AS NVARCHAR(12));
                EXEC @Lock = sp_getapplock @Resource = @CreatorBucket, @LockMode = 'Exclusive',
                                           @LockOwner = 'Transaction', @LockTimeout = 15000;
                IF @Lock < 0
                    THROW 50999, N'INTERNAL:The attachment quota is busy', 1;

                SET @CreatorUsed =
                    ISNULL((SELECT SUM(SizeBytes) FROM app.FileAttachment
                            WHERE IsDeleted = 0 AND ProjectId IS NULL AND CreatedBy = @CreatorId), 0);
                IF @CreatorUsed + @CreatorMovingBytes > @QuotaBytes
                    THROW 50006, N'QUOTA_EXCEEDED:The uploader''s project-less quota has no room for this activity''s attachments', 1;
            END;
        END;
    END;

    DECLARE @MovedFiles TABLE (FileAttachmentId INT PRIMARY KEY, OldProjectId INT NULL);
    UPDATE f SET ProjectId = @ProjectId
    OUTPUT inserted.FileAttachmentId, deleted.ProjectId INTO @MovedFiles
    FROM app.FileAttachment f
    JOIN app.DailyActivityFile l ON l.FileAttachmentId = f.FileAttachmentId
    WHERE l.DailyActivityId = @DailyActivityId AND f.IsDeleted = 0
      AND (f.ProjectId <> @ProjectId
           OR (f.ProjectId IS NULL AND @ProjectId IS NOT NULL)
           OR (f.ProjectId IS NOT NULL AND @ProjectId IS NULL));

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    SELECT @ActorUserId, N'Move', N'app.FileAttachment', CAST(m.FileAttachmentId AS NVARCHAR(64)),
           (SELECT m.FileAttachmentId AS FileAttachmentId, @DailyActivityId AS DailyActivityId,
                   m.OldProjectId AS ProjectId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES),
           (SELECT f.FileAttachmentId, @DailyActivityId AS DailyActivityId, f.ProjectId, f.FileName,
                   f.SizeBytes, f.Sha256
            FROM app.FileAttachment f WHERE f.FileAttachmentId = m.FileAttachmentId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES)
    FROM @MovedFiles m;

    INSERT INTO audit.AuditLog (ActorUserId, Action, EntityName, EntityId, BeforeJson, AfterJson)
    VALUES (@ActorUserId, N'Update', N'app.DailyActivity', CAST(@DailyActivityId AS NVARCHAR(64)), @Before,
            (SELECT DailyActivityId, [ProjectId], [ActivityStatusId], [Requester], [Task], [MyActivity], [ActivityDate], [Comments], [RequestDate], [Status], [CompleteDate], [ContactMethod], [TimeSpent], [AssignedTo], [TaskType], [Progress]
             FROM app.DailyActivity WHERE DailyActivityId = @DailyActivityId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER));

    COMMIT;

    SELECT DailyActivityId,
           [ProjectId],
           [ActivityStatusId],
           (SELECT Label FROM app.LookupOption WHERE LookupOptionId = DailyActivity.ActivityStatusId) AS ActivityStatus,
           [Requester],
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
           [TaskType],
           [Progress],
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.DailyActivity
    WHERE DailyActivityId = @DailyActivityId;
END;
GO
