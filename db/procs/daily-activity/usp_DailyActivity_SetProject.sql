-- usp_DailyActivity_SetProject — move a daily activity between projects or unlink it to the
-- project-less shared space. Mirrors usp_Board_SetProject: crosses two projects' access, so it
-- locks the activity row inside a transaction and checks both scopes:
--   * Manager + 'daily-activities:delete' on the current activity's project ONLY when leaving
--     a project (@RowProjectId IS NOT NULL; linking a project-less activity into a project needs
--     only Contributor + 'daily-activities:create' on the destination).
--   * Contributor + 'daily-activities:create' on the destination project (@AllowProjectless = 1).
-- Attachments move with the activity under the destination project's quota lock, requiring a
-- positive @QuotaBytes whenever live file bytes move, and each moved attachment is audited.
-- THROW 50001 NOT_FOUND | 50002 CONFLICT | 50003 FORBIDDEN_ROW | 50004 VALIDATION | 50006 QUOTA_EXCEEDED.
-- Entity app.DailyActivity. Module: daily-activities (#19).
USE ProjectManager;
GO
CREATE OR ALTER PROCEDURE dbo.usp_DailyActivity_SetProject
    @DailyActivityId INT,
    @RowVer          BIGINT,
    @ProjectId       INT    = NULL,
    @QuotaBytes      BIGINT = NULL,
    @ActorUserId     INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRAN;

    DECLARE @CurrentVer BIGINT, @RowProjectId INT, @DisplayName NVARCHAR(255);
    SELECT @CurrentVer = CAST(RowVer AS BIGINT),
           @RowProjectId = ProjectId,
           @DisplayName = NULLIF(LEFT(LTRIM(RTRIM(COALESCE([Task], [Requester]))), 255), N'')
    FROM app.DailyActivity WITH (UPDLOCK, HOLDLOCK)
    WHERE DailyActivityId = @DailyActivityId AND IsDeleted = 0;
    IF @CurrentVer IS NULL
        THROW 50001, N'NOT_FOUND:DailyActivity not found', 1;

    IF @RowProjectId IS NOT NULL
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM app.Project WHERE ProjectId = @RowProjectId AND IsDeleted = 0)
            THROW 50001, N'NOT_FOUND:DailyActivity not found', 1;

        EXEC dbo.usp_DailyActivity_AssertAccess
             @DailyActivityId = @DailyActivityId, @ActorUserId = @ActorUserId,
             @MinLevel = N'Manager', @Permission = N'daily-activities:delete';
    END;

    EXEC dbo.usp_Project_AssertAccess
         @ProjectId = @ProjectId, @ActorUserId = @ActorUserId,
         @MinLevel = N'Contributor', @Permission = N'daily-activities:create', @AllowProjectless = 1;

    IF @CurrentVer <> @RowVer
        THROW 50002, N'CONFLICT:DailyActivity was modified by someone else', 1;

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

    DELETE FROM app.DailyActivityCell
    WHERE DailyActivityId = @DailyActivityId AND (@ProjectId IS NULL OR ProjectId <> @ProjectId);

    DECLARE @Before NVARCHAR(MAX) =
        (SELECT DailyActivityId, [ProjectId], [Task], KeyDeliverableId, BoardCardId, FinancialLineId
         FROM app.DailyActivity WHERE DailyActivityId = @DailyActivityId
         FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES);

    -- What the activity was spent on belongs to the project it leaves.
    UPDATE app.DailyActivity SET
        [ProjectId]  = @ProjectId,
        KeyDeliverableId = CASE WHEN ProjectId = @ProjectId THEN KeyDeliverableId END,
        BoardCardId      = CASE WHEN ProjectId = @ProjectId THEN BoardCardId END,
        FinancialLineId  = CASE WHEN ProjectId = @ProjectId THEN FinancialLineId END,
        UpdatedAtUtc = SYSUTCDATETIME(),
        UpdatedBy    = @ActorUserId
    WHERE DailyActivityId = @DailyActivityId AND IsDeleted = 0
      AND CAST(RowVer AS BIGINT) = @RowVer;
    IF @@ROWCOUNT = 0
        THROW 50002, N'CONFLICT:DailyActivity was modified by someone else', 1;

    DECLARE @MovedFiles TABLE (FileAttachmentId INT PRIMARY KEY, OldProjectId INT NULL);
    UPDATE f SET ProjectId = @ProjectId
    OUTPUT inserted.FileAttachmentId, deleted.ProjectId INTO @MovedFiles
    FROM app.FileAttachment f
    JOIN app.DailyActivityFile l ON l.FileAttachmentId = f.FileAttachmentId
    WHERE l.DailyActivityId = @DailyActivityId AND f.IsDeleted = 0
      AND (f.ProjectId <> @ProjectId
           OR (f.ProjectId IS NULL AND @ProjectId IS NOT NULL)
           OR (f.ProjectId IS NOT NULL AND @ProjectId IS NULL));

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    SELECT @ActorUserId, @ProjectId, N'Move', N'app.FileAttachment', CAST(m.FileAttachmentId AS NVARCHAR(64)),
           NULLIF(LEFT(f2.FileName, 255), N''),
           (SELECT m.FileAttachmentId AS FileAttachmentId, @DailyActivityId AS DailyActivityId,
                   m.OldProjectId AS ProjectId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES),
           (SELECT f.FileAttachmentId, @DailyActivityId AS DailyActivityId, f.ProjectId, f.FileName,
                   f.SizeBytes, f.Sha256
            FROM app.FileAttachment f WHERE f.FileAttachmentId = m.FileAttachmentId
            FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES)
    FROM @MovedFiles m
    JOIN app.FileAttachment f2 ON f2.FileAttachmentId = m.FileAttachmentId;

    INSERT INTO audit.AuditLog (ActorUserId, ProjectId, Action, EntityName, EntityId, EntityDisplayName, BeforeJson, AfterJson)
    VALUES (@ActorUserId, @ProjectId, N'SetProject', N'app.DailyActivity', CAST(@DailyActivityId AS NVARCHAR(64)),
            @DisplayName, @Before,
            (SELECT DailyActivityId, [ProjectId], [Task], KeyDeliverableId, BoardCardId, FinancialLineId
             FROM app.DailyActivity WHERE DailyActivityId = @DailyActivityId
             FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES));

    EXEC internal.usp_Assignment_SyncRecord @ActorUserId = @ActorUserId, @EntityName = N'app.DailyActivity', @EntityId = @DailyActivityId;

    EXEC internal.usp_SearchDocument_Sync @EntityName = N'daily-activity', @EntityId = @DailyActivityId;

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
           KeyDeliverableId,
           BoardCardId,
           FinancialLineId,
           IsBillable,
           HourlyRateSnapshot,
           CreatedAtUtc,
           UpdatedAtUtc,
           CAST(RowVer AS BIGINT) AS RowVer
    FROM app.DailyActivity
    WHERE DailyActivityId = @DailyActivityId;
END;
GO
